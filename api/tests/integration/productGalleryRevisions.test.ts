import 'reflect-metadata';
import {strict as assert} from 'node:assert';
import {test} from 'node:test';
import {randomUUID} from 'node:crypto';
import knex,{type Knex} from 'knex';
import {createDatabaseConfig} from '../../src/config/database';
import type {KnexService} from '../../src/db/knex.service';
import type {CurrentUser} from '../../src/common/auth/auth.types';
import {ProductGroupRepository} from '../../src/modules/product-group/product-group.repository';
import {ProductGroupService} from '../../src/modules/product-group/product-group.service';
import {ProductRevisionService} from '../../src/modules/product-group/productRevision.service';
import {OperationsWork} from '../../src/modules/operations/operationsWork';

test('published gallery replacements retain live images and file usage until source-bound review',async suite=>{
  assert.match(process.env.DATABASE_NAME??'',/_qa_nia_\d{13}$/);assert.equal(process.env.AI_PROVIDER,'openai');assert.equal(process.env.AI_LIVE_REQUESTS_ENABLED,'true');
  const db=knex(createDatabaseConfig());class Rollback extends Error{}
  try{await assert.rejects(db.transaction(async trx=>{
    const group=randomUUID(),variant=randomUUID(),author=randomUUID(),reviewer=randomUUID(),role=randomUUID();
    const category=await trx('product_category as c').join('product_category as p','p.id','c.parent_id').where({'c.status':'active','p.status':'active'}).whereNull('c.deleted_at').whereNull('p.deleted_at').whereNull('p.parent_id').first('c.id');assert.ok(category);
    const files=await trx('file_metadata').whereNull('deleted_at').where('mime_type','like','image/%').orderBy('id').limit(2).pluck('id');assert.equal(files.length,2);
    await trx('admin_role').insert({id:role,code:`qa_gallery_${role}`,name:'QA gallery editor',status:'active'});
    const codes=['product_group.read','product_group.update','product_variant.read'];
    const permissions=await trx('admin_permission').whereIn('code',codes).select('id','code');assert.equal(permissions.length,codes.length);
    await trx('admin_role_permission').insert(permissions.map(permission=>({admin_role_id:role,admin_permission_id:permission.id})));
    await trx('admin_user').insert([author,reviewer].map(id=>({id,email:`${id}@qa.invalid`,display_name:'QA gallery actor',password_hash:'not-a-login-hash',status:'active'})));
    const superRole=await trx('admin_role').where({code:'super_admin'}).first('id');assert.ok(superRole);
    await trx('admin_user_role').insert([{admin_user_id:author,admin_role_id:role},{admin_user_id:reviewer,admin_role_id:superRole.id}]);
    await trx('product_group').insert({id:group,name:'QA gallery revision',slug:`qa-gallery-${group}`,category_id:category.id,thumbnail_file_id:files[0],status:'active',review_status:'approved',publish_status:'published'});
    await trx('product_variant').insert({id:variant,product_group_id:group,sku:`PRIVATE-${variant}`,model_code:`Maker-001-AbC-${variant}`,variant_name:'QA gallery model',status:'active',review_status:'approved',publish_status:'published'});
    const images=files.map((file_id,index)=>({file_id,product_variant_id:index?variant:null,alt_text:`Approved ${index}`}));
    await new ProductGroupRepository({db:trx}as unknown as KnexService).replaceProductImages(group,images,false);
    const actor:CurrentUser={id:author,email:'',display_name:'QA',status:'active',roles:['obsolete_role'],permissions:[]};
    function services(transaction:Knex.Transaction){const connection={db:transaction}as unknown as KnexService;return{groups:new ProductGroupService(new ProductGroupRepository(connection)),revisions:new ProductRevisionService(connection)};}
    async function isolated(name:string,body:(transaction:Knex.Transaction)=>Promise<void>){await suite.test(name,async()=>assert.rejects(trx.transaction(async transaction=>{await body(transaction);throw new Rollback();}),Rollback));}
    await isolated('replacement stages an immutable diff and publishes retained IDs, scopes, order and file links once',async transaction=>{
      const service=services(transaction),context=await service.groups.listProductImages(group);
      const before=await transaction('product_image').where({product_group_id:group}).orderBy('id'),beforeLinks=await transaction('file_usage').where({entity_type:'product_image'}).whereIn('entity_id',before.map(row=>row.id)).orderBy('id');
      const next=[{...images[1],alt_text:'Proposed manufacturer image'},images[0]];
      const input={images:next,expected_fingerprint:(context as unknown as {edit_fingerprint:string}).edit_fingerprint};
      const response=await service.groups.replaceProductImages(group,input,actor);assert.ok('revision'in response,'A published gallery edit must stage rather than write live images');
      assert.deepEqual(await transaction('product_image').where({product_group_id:group}).orderBy('id'),before);
      assert.deepEqual(await transaction('file_usage').where({entity_type:'product_image'}).whereIn('entity_id',before.map(row=>row.id)).orderBy('id'),beforeLinks);
      const revisionId=(response as {revision:{id:string}}).revision.id;
      await service.revisions.decide(group,revisionId,reviewer,'publish');await service.revisions.decide(group,revisionId,reviewer,'publish');
      const saved=await transaction('product_image').where({product_group_id:group}).whereNull('deleted_at').orderBy('sort_order');assert.deepEqual(saved.map(row=>row.file_id),next.map(row=>row.file_id));assert.deepEqual(new Set(saved.map(row=>row.id)),new Set(before.map(row=>row.id)));assert.equal(saved[0].alt_text,next[0].alt_text);assert.equal(saved[0].product_variant_id,variant);
      const parent=await transaction('product_group').where({id:group}).first();assert.equal(parent.review_status,'approved');assert.equal(parent.publish_status,'published');
      for(const row of saved)assert.ok(await transaction('file_usage').where({entity_type:'product_image',entity_id:row.id,file_id:row.file_id}).whereNull('deleted_at').first());
    });
    const propose=async(transaction:Knex.Transaction,next:typeof images)=>{
      const service=services(transaction),context=await service.groups.listProductImages(group,author);
      const result=await service.groups.replaceProductImages(group,{images:next,expected_fingerprint:context.edit_fingerprint},actor);assert.ok('revision'in result&&result.revision);return result.revision.id;
    };
    await isolated('an empty approved replacement archives raw image rows and file links without deleting their history',async transaction=>{
      const revision=await propose(transaction,[]);await services(transaction).revisions.decide(group,revision,reviewer,'publish');
      const raw=await transaction('product_image').where({product_group_id:group});assert.equal(raw.length,2);assert.ok(raw.every(row=>row.deleted_at));
      assert.equal((await transaction('file_usage').where({entity_type:'product_image'}).whereIn('entity_id',raw.map(row=>row.id)).whereNull('deleted_at')).length,0);
    });
    await isolated('a competing gallery change rejects the stale proposal and Work marks the same source blocked',async transaction=>{
      const revision=await propose(transaction,[{...images[0],alt_text:'Pending'},images[1]]);
      await transaction('product_image').where({product_group_id:group,file_id:files[0]}).update({alt_text:'Changed externally'});
      const service=services(transaction);assert.equal((await service.revisions.list(group,reviewer)).items.find(row=>row.id===revision)?.is_stale,true);
      await assert.rejects(service.revisions.decide(group,revision,reviewer,'publish'),{code:'PRODUCT_REVISION_STALE'});
      const work=new OperationsWork({db:transaction}as unknown as KnexService);assert.equal((await work.list(author,{source:'product_revision',view:'blocked',q:'QA gallery revision'})).pagination.total,1);
    });
    await isolated('revoked variant read hides a gallery revision that removes all model images and blocks publication by its former author',async transaction=>{
      const revision=await propose(transaction,[images[0]]),permission=permissions.find(row=>row.code==='product_variant.read')!;
      await transaction('admin_role_permission').where({admin_role_id:role,admin_permission_id:permission.id}).delete();
      const service=services(transaction);await assert.rejects(service.groups.listProductImages(group,author),{code:'AUTH_FORBIDDEN'});
      assert.equal((await service.revisions.list(group,author)).items.length,0);
      const work=new OperationsWork({db:transaction}as unknown as KnexService);assert.equal((await work.list(author,{source:'product_revision',q:'QA gallery revision'})).pagination.total,0);
      await assert.rejects(service.revisions.decide(group,revision,reviewer,'publish'),{code:'AUTH_FORBIDDEN'});assert.equal((await transaction('product_image').where({product_group_id:group}).whereNull('deleted_at')).length,2);
    });
    await isolated('files archived after preview cannot be published and the pending gallery remains unchanged',async transaction=>{
      const revision=await propose(transaction,[images[0]]);await transaction('file_metadata').where({id:files[0]}).update({deleted_at:transaction.fn.now()});
      await assert.rejects(services(transaction).revisions.decide(group,revision,reviewer,'publish'));
      assert.equal((await transaction('product_group_revision').where({id:revision}).first()).status,'pending_review');assert.equal((await transaction('product_image').where({product_group_id:group}).whereNull('deleted_at')).length,2);
    });
    await isolated('a draft gallery uses ordinary business writes with a fresh fingerprint and still requires current grants',async transaction=>{
      await transaction('product_group').where({id:group}).update({review_status:'draft',publish_status:'unpublished'});
      const service=services(transaction),saved=await service.groups.replaceProductImages(group,{images:[images[0]]},actor);assert.ok(!('revision'in saved));assert.equal(saved.items.length,1);
      const context=await service.groups.listProductImages(group,author);assert.match(context.edit_fingerprint,/^[a-f0-9]{64}$/);
      const permission=permissions.find(row=>row.code==='product_group.update')!;await transaction('admin_role_permission').where({admin_role_id:role,admin_permission_id:permission.id}).delete();
      await assert.rejects(service.groups.replaceProductImages(group,{images:[],expected_fingerprint:context.edit_fingerprint},actor),{code:'AUTH_FORBIDDEN'});
    });
    await isolated('an audit failure rolls back approved gallery rows, file links and the decision event atomically',async transaction=>{
      const revision=await propose(transaction,[]),trigger=`qa_gallery_audit_${randomUUID().replaceAll('-','')}`;
      const before=await transaction('product_image').where({product_group_id:group}).orderBy('id');
      const links=await transaction('file_usage').where({entity_type:'product_image'}).whereIn('entity_id',before.map(row=>row.id)).orderBy('id');
      await transaction.raw(`CREATE FUNCTION ${trigger}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.actor_id='${reviewer}' AND NEW.action='update' THEN RAISE EXCEPTION 'qa gallery audit failure'; END IF; RETURN NEW; END $$; CREATE TRIGGER ${trigger} BEFORE INSERT ON audit_log FOR EACH ROW EXECUTE FUNCTION ${trigger}()`);
      await assert.rejects(services(transaction).revisions.decide(group,revision,reviewer,'publish'),/qa gallery audit failure/);
      assert.deepEqual(await transaction('product_image').where({product_group_id:group}).orderBy('id'),before);
      assert.deepEqual(await transaction('file_usage').where({entity_type:'product_image'}).whereIn('entity_id',before.map(row=>row.id)).orderBy('id'),links);
      assert.equal((await transaction('product_group_revision').where({id:revision}).first()).status,'pending_review');assert.equal(Number((await transaction('business_event').where({source_record_id:revision,type:'review_decided'}).count('* as total').first())!.total),0);
    });
    await isolated('legacy galleries above the new image limit remain fully fingerprinted and can submit an explicit reviewed cleanup',async transaction=>{
      const legacyFiles=await transaction('file_metadata').whereNull('deleted_at').where('mime_type','like','image/%').whereNotIn('id',files).orderBy('id').limit(81).pluck('id');assert.equal(legacyFiles.length,81);
      await transaction('product_image').insert(legacyFiles.map((file_id,index)=>({id:randomUUID(),product_group_id:group,product_variant_id:null,file_id,alt_text:`Legacy ${index}`,sort_order:index+2})));
      const service=services(transaction),context=await service.groups.listProductImages(group,author);
      assert.match(context.edit_fingerprint,/^[a-f0-9]{64}$/);assert.equal(context.items.length,83);
      const revision=await propose(transaction,images);const stored=await transaction('product_group_revision').where({id:revision}).first();assert.equal(stored.base_snapshot.rows.length,83);
      await service.revisions.decide(group,revision,reviewer,'publish');assert.equal((await transaction('product_image').where({product_group_id:group}).whereNull('deleted_at')).length,2);
      assert.equal((await transaction('product_image').where({product_group_id:group})).length,83);
    });
    throw new Rollback();
  }),Rollback);}finally{await db.destroy();}
});

import 'reflect-metadata';
import {strict as assert} from 'node:assert';
import {test} from 'node:test';
import {randomUUID} from 'node:crypto';
import knex,{type Knex} from 'knex';
import {createDatabaseConfig} from '../../src/config/database';
import type {KnexService} from '../../src/db/knex.service';
import type {CurrentUser} from '../../src/common/auth/auth.types';
import {LogicUserReferenceRepository} from '../../src/common/users/logic-user-reference.repository';
import {ProductGroupRepository} from '../../src/modules/product-group/product-group.repository';
import {TechnicalDocumentRepository} from '../../src/modules/technical-document/technical-document.repository';
import {MediaIntakeRepository} from '../../src/modules/mediaIntake/mediaIntakeRepository';
import {MediaIntakeService} from '../../src/modules/mediaIntake/mediaIntakeService';
import type {LocalMediaAnalysis} from '../../src/modules/mediaIntake/localMediaAnalysis';
import {ProductRevisionService} from '../../src/modules/product-group/productRevision.service';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {join,resolve,relative,isAbsolute} from 'node:path';
import {FILE_LIBRARY_STORAGE_ROOT} from '../../src/modules/file/file-storage';

test('media image attachment uses confirmed sources, actual grants and ordinary product publication review',async suite=>{
  assert.match(process.env.DATABASE_NAME??'',/_qa_nia_\d{13}$/);assert.equal(process.env.AI_PROVIDER,'openai');assert.equal(process.env.AI_LIVE_REQUESTS_ENABLED,'true');
  const db=knex(createDatabaseConfig());class Rollback extends Error{}
  try{await assert.rejects(db.transaction(async trx=>{
    const group=randomUUID(),variant=randomUUID(),editor=randomUUID(),reviewer=randomUUID(),role=randomUUID();
    const category=await trx('product_category as c').join('product_category as p','p.id','c.parent_id').where({'c.status':'active','p.status':'active'}).whereNull('c.deleted_at').whereNull('p.deleted_at').whereNull('p.parent_id').first('c.id');assert.ok(category);
    const files=await trx('file_metadata').whereNull('deleted_at').where('mime_type','like','image/%').orderBy('id').limit(2).pluck('id');assert.equal(files.length,2);
    const codes=['product_group.read','product_group.update','product_variant.read','file.read','file.create'];
    await trx('admin_role').insert({id:role,code:`qa_media_review_${role}`,name:'QA media revision editor',status:'active'});const permissions=await trx('admin_permission').whereIn('code',codes).select('id','code');assert.equal(permissions.length,codes.length);
    await trx('admin_role_permission').insert(permissions.map(row=>({admin_role_id:role,admin_permission_id:row.id})));
    await trx('admin_user').insert([editor,reviewer].map(id=>({id,email:`${id}@qa.invalid`,display_name:'QA media actor',password_hash:'not-a-login-hash',status:'active'})));
    const superRole=await trx('admin_role').where({code:'super_admin'}).first('id');assert.ok(superRole);await trx('admin_user_role').insert([{admin_user_id:editor,admin_role_id:role},{admin_user_id:reviewer,admin_role_id:superRole.id}]);
    await trx('product_group').insert({id:group,name:'QA media product revision',slug:`qa-media-review-${group}`,category_id:category.id,thumbnail_file_id:files[0],status:'active',review_status:'approved',publish_status:'published'});
    await trx('product_variant').insert({id:variant,product_group_id:group,sku:`PRIVATE-${variant}`,model_code:`Maker-001-${variant}`,variant_name:'QA media model',status:'active',review_status:'approved',publish_status:'published'});
    await trx('variant_attribute').insert({product_variant_id:variant,attribute_name:'Công suất',attribute_value:'100 W'});
    await new ProductGroupRepository({db:trx}as unknown as KnexService).replaceProductImages(group,[{file_id:files[0],product_variant_id:null,alt_text:'Approved image'}]);
    const actor:CurrentUser={id:editor,email:'',display_name:'QA',status:'active',roles:['cached_role'],permissions:codes};
    function services(transaction:Knex.Transaction){const connection={db:transaction}as unknown as KnexService;return{media:new MediaIntakeService(new MediaIntakeRepository(connection,new TechnicalDocumentRepository(connection)),new LogicUserReferenceRepository(connection),{}as LocalMediaAnalysis),revisions:new ProductRevisionService(connection)};}
    async function prepare(transaction:Knex.Transaction,setThumbnail=false){
      const service=services(transaction),batch=await service.media.createBatch({batch_name:'QA confirmed media revision'},actor);
      const item=await service.media.addItem(batch.batch.id,{file_id:files[1]},actor);assert.ok(item.item);
      await service.media.confirmItem(batch.batch.id,item.item.id,{mode:'attach',attachments:[{kind:'image',product_group_id:group,product_variant_id:variant,set_thumbnail:setThumbnail}]},actor);
      return{service,batch:batch.batch.id,item:item.item.id};
    }
    async function isolated(name:string,body:(transaction:Knex.Transaction)=>Promise<void>){await suite.test(name,async()=>assert.rejects(trx.transaction(async transaction=>{await body(transaction);throw new Rollback();}),Rollback));}
    await isolated('identical uploaded bytes reuse the existing image only in the exact same model scope',async transaction=>{
      const directory=await mkdtemp(join(FILE_LIBRARY_STORAGE_ROOT,'qa-media-duplicate-'));
      try{
        const template=await transaction('file_metadata').where({id:files[0]}).first(),fileIds=[randomUUID(),randomUUID(),randomUUID()];
        for(const [index,id]of fileIds.entries()){
          const bytes=Buffer.from(index===2?'other image data':'same image bytes'),path=join(directory,`${id}.webp`);await writeFile(path,bytes);
          await transaction('file_metadata').insert({...template,id,stored_path:path,storage_location:'local',original_filename:'same-name.webp',file_size:bytes.length});
        }
        await new ProductGroupRepository({db:transaction}as unknown as KnexService).replaceProductImages(group,[{file_id:files[0],product_variant_id:null},{file_id:fileIds[0],product_variant_id:variant}]);
        const {media}=services(transaction),batch=await media.createBatch({batch_name:'QA duplicate image'},actor),added=await media.addItem(batch.batch.id,{file_id:fileIds[1]},actor);assert.ok(added.item);
        const before=await transaction('product_image').where({product_group_id:group}).orderBy('id');
        await media.confirmItem(batch.batch.id,added.item.id,{mode:'attach',attachments:[{kind:'image',product_group_id:group,product_variant_id:variant,set_thumbnail:false}]},actor);
        const applied=await media.applyBatch(batch.batch.id,actor);assert.equal(applied.applied,1);assert.equal(applied.pending_review,0);
        assert.deepEqual(await transaction('product_image').where({product_group_id:group}).orderBy('id'),before);
        assert.equal((await transaction('media_intake_item').where({id:added.item.id}).first()).applied_result[0].duplicate,true);
        const secondBatch=await media.createBatch({batch_name:'QA same filename different bytes'},actor),different=await media.addItem(secondBatch.batch.id,{file_id:fileIds[2]},actor);assert.ok(different.item);
        await media.confirmItem(secondBatch.batch.id,different.item.id,{mode:'attach',attachments:[{kind:'image',product_group_id:group,product_variant_id:variant,set_thumbnail:false}]},actor);
        assert.equal((await media.applyBatch(secondBatch.batch.id,actor)).pending_review,1);
      }finally{
        const target=resolve(directory),within=relative(FILE_LIBRARY_STORAGE_ROOT,target);assert.ok(within&&!within.startsWith('..')&&!isAbsolute(within));await rm(target,{recursive:true});
      }
    });
    await isolated('applying a published image creates one pending product revision and does not mutate live image/file links',async transaction=>{
      const before=await transaction('product_image').where({product_group_id:group}).orderBy('id');
      const {service,batch,item}=await prepare(transaction),applied=await service.media.applyBatch(batch,actor);
      assert.equal((applied as unknown as {pending_review:number}).pending_review,1);assert.equal(applied.applied,0);
      assert.deepEqual(await transaction('product_image').where({product_group_id:group}).orderBy('id'),before);
      const result=(await transaction('media_intake_item').where({id:item}).first()).applied_result[0];assert.ok(result.revision_id);assert.equal(result.review_status,'pending_review');
      await service.media.applyBatch(batch,actor);assert.equal(Number((await transaction('product_group_revision').where({product_group_id:group}).count('* as total').first())!.total),1);
      await service.revisions.decide(group,result.revision_id,reviewer,'publish');const images=await transaction('product_image').where({product_group_id:group}).whereNull('deleted_at');assert.equal(images.length,2);assert.equal(images.find(image=>image.file_id===files[1])?.product_variant_id,variant);
      const detail=await service.media.getBatch(batch,actor);assert.equal((detail.items[0].applied_result as Array<{review_status:string}>)[0].review_status,'published');
    });
    await isolated('assigning one selected image leaves another confirmed file and its revision untouched',async transaction=>{
      const {service,batch,item}=await prepare(transaction);
      const other=await service.media.addItem(batch,{file_id:files[0]},actor);assert.ok(other.item);
      await service.media.confirmItem(batch,other.item.id,{mode:'attach',attachments:[{kind:'image',product_group_id:group,product_variant_id:null,set_thumbnail:false}]},actor);
      const before=await transaction('media_intake_item').where({id:other.item.id}).first();
      const result=await service.media.applyBatch(batch,actor,{item_ids:[item]});
      assert.equal(result.pending_review,1);assert.equal(result.errors.length,0);
      assert.deepEqual(await transaction('media_intake_item').where({id:other.item.id}).first(),before);
      assert.equal(result.items.find(entry=>entry.id===other.item!.id)?.status,'confirmed');
      assert.equal(Number((await transaction('product_group_revision').where({product_group_id:group}).count('* as total').first())!.total),1);
      const saved=await transaction('media_intake_item').where({id:item}).first();
      await service.revisions.decide(group,saved.applied_result[0].revision_id,reviewer,'publish');
      const updated=(await service.media.getBatch(batch,actor)).items.find(entry=>entry.id===item)!;
      assert.equal((updated.applied_result as Array<{review_status:string}>)[0].review_status,'published');
    });
    await isolated('an image source changed after confirmation requires a new confirmation and keeps the file retryable',async transaction=>{
      const {service,batch,item}=await prepare(transaction);await transaction('product_image').where({product_group_id:group}).update({alt_text:'Changed after confirmation'});
      const response=await service.media.applyBatch(batch,actor);assert.equal(response.applied,0);assert.equal(response.errors.length,1);assert.equal((await transaction('media_intake_item').where({id:item}).first()).status,'confirmed');assert.equal(Number((await transaction('product_group_revision').where({product_group_id:group}).count('* as total').first())!.total),0);
    });
    await isolated('revoked product update grant cannot use a previously confirmed media decision or stale session roles',async transaction=>{
      const {service,batch,item}=await prepare(transaction),permission=permissions.find(row=>row.code==='product_group.update')!;await transaction('admin_role_permission').where({admin_role_id:role,admin_permission_id:permission.id}).delete();
      const before=await transaction('media_intake_item').where({id:item}).first(),events=await transaction('business_event').where({media_batch_id:batch}).orderBy('sequence');
      await assert.rejects(service.media.applyBatch(batch,{...actor,roles:['super_admin']}),{code:'AUTH_FORBIDDEN'});
      assert.deepEqual(await transaction('media_intake_item').where({id:item}).first(),before);assert.deepEqual(await transaction('business_event').where({media_batch_id:batch}).orderBy('sequence'),events);assert.equal(Number((await transaction('product_group_revision').where({product_group_id:group}).count('* as total').first())!.total),0);
    });
    await isolated('a closed media batch cannot apply an earlier confirmed item',async transaction=>{
      const {service,batch,item}=await prepare(transaction);await transaction('media_intake_batch').where({id:batch}).update({status:'archived'});
      const response=await service.media.applyBatch(batch,actor);assert.equal(response.applied,0);assert.equal(response.errors.length,1);assert.equal((await transaction('media_intake_item').where({id:item}).first()).status,'confirmed');
    });
    await isolated('a published product missing its legacy thumbnail gets one atomic reviewed image and thumbnail change',async transaction=>{
      await transaction('product_group').where({id:group}).update({thumbnail_file_id:null});
      const {service,batch,item}=await prepare(transaction,true),response=await service.media.applyBatch(batch,actor);assert.equal(response.pending_review,1);
      assert.equal((await transaction('product_group').where({id:group}).first()).thumbnail_file_id,null);
      const result=(await transaction('media_intake_item').where({id:item}).first()).applied_result[0];await service.revisions.decide(group,result.revision_id,reviewer,'publish');
      const parent=await transaction('product_group').where({id:group}).first();assert.equal(parent.thumbnail_file_id,files[1]);assert.equal(parent.publish_status,'published');assert.equal(parent.review_status,'approved');
      assert.ok(await transaction('file_usage').where({entity_type:'product_group',entity_id:group,field_name:'thumbnail_file_id',file_id:files[1]}).whereNull('deleted_at').first());
    });
    await isolated('Super Admin image application also queues review; rejecting the revision leaves live images intact',async transaction=>{
      const service=services(transaction),superActor={...actor,id:reviewer,roles:['cached_role'],permissions:codes};
      const batch=await service.media.createBatch({batch_name:'QA Super media proposal'},superActor),item=await service.media.addItem(batch.batch.id,{file_id:files[1]},superActor);assert.ok(item.item);
      await service.media.confirmItem(batch.batch.id,item.item.id,{mode:'attach',attachments:[{kind:'image',product_group_id:group.toUpperCase(),product_variant_id:variant.toUpperCase(),set_thumbnail:false}]},superActor);
      const response=await service.media.applyBatch(batch.batch.id,superActor);assert.equal(response.pending_review,1);assert.equal(response.applied,0);
      const result=(await transaction('media_intake_item').where({id:item.item.id}).first()).applied_result[0];await service.revisions.decide(group,result.revision_id,reviewer,'reject','Giữ ảnh đang công bố');
      assert.equal((await transaction('product_image').where({product_group_id:group}).whereNull('deleted_at')).length,1);
      const detail=await service.media.getBatch(batch.batch.id,superActor);assert.equal((detail.items[0].applied_result as Array<{review_status:string}>)[0].review_status,'rejected');
    });
    await isolated('old decisions without a server source confirmation cannot apply and can be confirmed again explicitly',async transaction=>{
      const {service,batch,item}=await prepare(transaction);const raw=await transaction('media_intake_item').where({id:item}).first('decision');delete raw.decision.confirmation;
      await transaction('media_intake_item').where({id:item}).update({decision:JSON.stringify(raw.decision)});
      const first=await service.media.applyBatch(batch,actor);assert.equal(first.applied,0);assert.equal(first.errors.length,1);
      await service.media.confirmItem(batch,item,raw.decision,actor);const next=await service.media.applyBatch(batch,actor);assert.equal(next.pending_review,1);
    });
    await isolated('changing the source file after confirmation prevents proposal creation',async transaction=>{
      const {service,batch,item}=await prepare(transaction);
      await transaction('file_metadata').where({id:files[1]}).update({original_filename:'changed-after-confirmation.png'});
      const response=await service.media.applyBatch(batch,actor);assert.equal(response.applied,0);assert.equal(response.pending_review,0);assert.equal(response.errors.length,1);
      assert.equal((await transaction('media_intake_item').where({id:item}).first()).status,'confirmed');
      assert.equal(Number((await transaction('product_group_revision').where({product_group_id:group}).count('* as total').first())!.total),0);
    });
    await isolated('media audit failure rolls back its item, proposal and business event together',async transaction=>{
      const {service,batch,item}=await prepare(transaction),trigger=`qa_media_audit_${randomUUID().replaceAll('-','')}`;
      const eventsBefore=await transaction('business_event').where({source_module:'product_revision'}).orderBy('sequence');
      await transaction.raw(`CREATE FUNCTION ${trigger}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.entity_type='media_intake_item' AND NEW.entity_id='${item}' THEN RAISE EXCEPTION 'qa media audit failure'; END IF; RETURN NEW; END $$; CREATE TRIGGER ${trigger} BEFORE INSERT ON audit_log FOR EACH ROW EXECUTE FUNCTION ${trigger}()`);
      const response=await service.media.applyBatch(batch,actor);assert.equal(response.applied,0);assert.equal(response.pending_review,0);assert.equal(response.errors.length,1);
      const persisted=await transaction('media_intake_item').where({id:item}).first();assert.equal(persisted.status,'confirmed');assert.equal(persisted.applied_result,null);
      assert.equal(Number((await transaction('product_group_revision').where({product_group_id:group}).count('* as total').first())!.total),0);
      assert.deepEqual(await transaction('business_event').where({source_module:'product_revision'}).orderBy('sequence'),eventsBefore);
    });
    await isolated('thumbnail publication audit failure rolls back both image and thumbnail links',async transaction=>{
      await transaction('product_group').where({id:group}).update({thumbnail_file_id:null});
      const {service,batch,item}=await prepare(transaction,true);await service.media.applyBatch(batch,actor);
      const result=(await transaction('media_intake_item').where({id:item}).first()).applied_result[0],trigger=`qa_media_publish_${randomUUID().replaceAll('-','')}`;
      const before=await transaction('product_image').where({product_group_id:group}).orderBy('id');
      await transaction.raw(`CREATE FUNCTION ${trigger}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.actor_id='${reviewer}' AND NEW.action='update' THEN RAISE EXCEPTION 'qa media publication audit failure'; END IF; RETURN NEW; END $$; CREATE TRIGGER ${trigger} BEFORE INSERT ON audit_log FOR EACH ROW EXECUTE FUNCTION ${trigger}()`);
      await assert.rejects(service.revisions.decide(group,result.revision_id,reviewer,'publish'),/qa media publication audit failure/);
      assert.equal((await transaction('product_group').where({id:group}).first()).thumbnail_file_id,null);
      assert.deepEqual(await transaction('product_image').where({product_group_id:group}).orderBy('id'),before);
      assert.equal(Number((await transaction('file_usage').where({entity_type:'product_group',entity_id:group,field_name:'thumbnail_file_id',file_id:files[1]}).whereNull('deleted_at').count('* as total').first())!.total),0);
      assert.equal((await transaction('product_group_revision').where({id:result.revision_id}).first()).status,'pending_review');
    });
    throw new Rollback();
  }),Rollback);}finally{await db.destroy();}
});

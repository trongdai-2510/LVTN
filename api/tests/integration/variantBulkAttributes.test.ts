import 'reflect-metadata';
import {strict as assert} from 'node:assert';
import {test} from 'node:test';
import {randomUUID} from 'node:crypto';
import knex from 'knex';
import {createDatabaseConfig} from '../../src/config/database';
import type {KnexService} from '../../src/db/knex.service';
import {VariantBulkAttributesService} from '../../src/modules/product-variant/variantBulkAttributes.service';
import {ProductRevisionService} from '../../src/modules/product-group/productRevision.service';

test('bulk attribute preview and apply keep real per-model sources, review and retry semantics',async suite=>{
  assert.match(process.env.DATABASE_NAME??'',/_qa_nia_\d{13}$/);assert.equal(process.env.AI_PROVIDER,'openai');assert.equal(process.env.AI_LIVE_REQUESTS_ENABLED,'true');
  const db=knex(createDatabaseConfig());class Rollback extends Error{}
  try{await assert.rejects(db.transaction(async trx=>{
    const group=randomUUID(),variants=Array.from({length:15},()=>randomUUID()),actor=randomUUID(),reviewer=randomUUID(),role=randomUUID();
    const category=await trx('product_category as c').join('product_category as p','p.id','c.parent_id').where({'c.status':'active','p.status':'active'}).whereNull('c.deleted_at').whereNull('p.deleted_at').whereNull('p.parent_id').first('c.id');assert.ok(category);
    const file=await trx('file_metadata').whereNull('deleted_at').where('mime_type','like','image/%').first('id');assert.ok(file);
    await trx('product_group').insert({id:group,name:'QA bulk source',slug:`qa-bulk-${group}`,category_id:category.id,thumbnail_file_id:file.id,status:'active',review_status:'approved',publish_status:'published'});
    await trx('product_variant').insert(variants.map((id,index)=>({id,product_group_id:group,sku:`PRIVATE-${id}`,model_code:`Maker-00${index}-AbC-${id}`,variant_name:`QA bulk ${index}`,status:'active',review_status:'approved',publish_status:'published'})));
    await trx('variant_attribute').insert(variants.flatMap(id=>[{product_variant_id:id,attribute_name:'Công suất',attribute_value:'100 W'},{product_variant_id:id,attribute_name:'Power Factor',attribute_value:'0.95'}]));
    await trx('admin_role').insert({id:role,code:`qa_bulk_${role}`,name:'QA custom bulk editor',status:'active'});const permissions=await trx('admin_permission').whereIn('code',['product_variant.read','product_variant.update']).select('id','code');assert.equal(permissions.length,2);
    await trx('admin_role_permission').insert(permissions.map(row=>({admin_role_id:role,admin_permission_id:row.id})));
    await trx('admin_user').insert({id:actor,email:`${actor}@qa.invalid`,display_name:'QA bulk editor',password_hash:'not-a-login-hash',status:'active'});await trx('admin_user_role').insert({admin_user_id:actor,admin_role_id:role});
    const superRole=await trx('admin_role').where({code:'super_admin'}).first('id');assert.ok(superRole);await trx('admin_user').insert({id:reviewer,email:`${reviewer}@qa.invalid`,display_name:'QA bulk reviewer',password_hash:'not-a-login-hash',status:'active'});await trx('admin_user_role').insert({admin_user_id:reviewer,admin_role_id:superRole.id});
    async function isolated(name:string,body:(service:VariantBulkAttributesService,transaction:typeof trx)=>Promise<void>){await suite.test(name,async()=>assert.rejects(trx.transaction(async transaction=>{await body(new VariantBulkAttributesService({db:transaction}as unknown as KnexService),transaction);throw new Rollback();}),Rollback));}
    const input=()=>({variant_ids:variants,attribute_name:'Công suất',attribute_value:'150 W',add_if_missing:false,request_key:randomUUID()});
    await isolated('15 published models create 15 pending revisions and change no live attribute, model or internal identity',async(service,transaction)=>{
      const before=await transaction('product_variant').whereIn('id',variants).orderBy('id'),attributes=await transaction('variant_attribute').whereIn('product_variant_id',variants).orderBy('id'),raw=input();
      const preview=await service.preview(actor,raw);assert.equal(preview.rows.filter(row=>row.status==='ready').length,15);assert.equal(JSON.stringify(preview).includes('PRIVATE-'),false);
      assert.equal((await service.preview(actor,raw)).id,preview.id);
      const applied=await service.apply(actor,preview.id,{variant_ids:variants});assert.equal(applied.counts.pending_review,15);assert.equal(applied.counts.applied,0);
      assert.deepEqual(await transaction('variant_attribute').whereIn('product_variant_id',variants).orderBy('id'),attributes);assert.deepEqual(await transaction('product_variant').whereIn('id',variants).orderBy('id'),before);
      await service.apply(actor,preview.id,{variant_ids:variants});assert.equal(Number((await transaction('product_group_revision').where({product_group_id:group}).count('* as total').first())!.total),15);
    });
    await isolated('mixed valid, unchanged, missing-field and unknown IDs retain distinct row outcomes without substitute targets',async(service,transaction)=>{
      await transaction('variant_attribute').where({product_variant_id:variants[1],attribute_name:'Công suất'}).update({attribute_value:'150 W'});
      await transaction('variant_attribute').where({product_variant_id:variants[2],attribute_name:'Công suất'}).delete();
      const ids=[variants[0],variants[1],variants[2],randomUUID()],before=await transaction('variant_attribute').whereIn('product_variant_id',ids).orderBy('id');
      const preview=await service.preview(actor,{...input(),variant_ids:ids});
      assert.equal(preview.counts.ready,1);assert.equal(preview.counts.skipped,2);assert.equal(preview.counts.blocked,1);
      const result=await service.apply(actor,preview.id,{variant_ids:ids});
      assert.equal(result.counts.pending_review,1);assert.equal(result.counts.skipped,2);assert.equal(result.counts.blocked,1);assert.equal(result.counts.applied,0);
      assert.deepEqual(result.rows.map(row=>row.variant_id),ids);
      assert.deepEqual(await transaction('variant_attribute').whereIn('product_variant_id',ids).orderBy('id'),before);
      const revisions=await transaction('product_group_revision').where({product_group_id:group});assert.equal(revisions.length,1);assert.equal(revisions[0].patch.child_edit.variant_id,variants[0]);
    });
    await isolated('a changed model conflicts per row while the other models remain independently reviewable',async(service,transaction)=>{
      const preview=await service.preview(actor,input());await transaction('variant_attribute').where({product_variant_id:variants[0],attribute_name:'Công suất'}).update({attribute_value:'200 W'});
      const applied=await service.apply(actor,preview.id,{variant_ids:variants});assert.equal(applied.counts.conflicted,1);assert.equal(applied.counts.pending_review,14);assert.equal(applied.counts.applied,0);
    });
    await isolated('Power Factor rejects watts and revoked grants cannot apply an earlier preview',async(service,transaction)=>{
      const invalid=await service.preview(actor,{...input(),attribute_name:'Power Factor',attribute_value:'150 W'});assert.equal(invalid.rows.filter(row=>row.status==='blocked').length,15);
      const preview=await service.preview(actor,input()),permission=permissions.find(row=>row.code==='product_variant.update')!;await transaction('admin_role_permission').where({admin_role_id:role,admin_permission_id:permission.id}).delete();
      await assert.rejects(service.apply(actor,preview.id,{variant_ids:variants}),{code:'AUTH_FORBIDDEN'});assert.equal(Number((await transaction('product_group_revision').where({product_group_id:group}).count('* as total').first())!.total),0);
    });
    await isolated('draft edits change only the selected field and a reviewed published result uses the ordinary publisher',async(service,transaction)=>{
      await transaction('product_variant').where({id:variants[0]}).update({review_status:'draft',publish_status:'unpublished'});
      const source=await transaction('product_variant').whereIn('id',variants).orderBy('id'),preview=await service.preview(actor,input());
      const applied=await service.apply(actor,preview.id,{variant_ids:variants});assert.equal(applied.counts.applied,1);assert.equal(applied.counts.pending_review,14);
      assert.equal((await transaction('variant_attribute').where({product_variant_id:variants[0],attribute_name:'Công suất'}).first()).attribute_value,'150 W');
      assert.equal((await transaction('variant_attribute').where({product_variant_id:variants[0],attribute_name:'Power Factor'}).first()).attribute_value,'0.95');
      assert.deepEqual(await transaction('product_variant').whereIn('id',variants).orderBy('id'),source);
      const row=applied.rows.find(row=>row.variant_id===variants[1])!;assert.ok(row.revision_id);
      await new ProductRevisionService({db:transaction}as unknown as KnexService).decide(group,row.revision_id,reviewer,'publish');
      assert.equal((await transaction('variant_attribute').where({product_variant_id:variants[1],attribute_name:'Công suất'}).first()).attribute_value,'150 W');
      assert.equal((await service.read(actor,preview.id)).rows.find(row=>row.variant_id===variants[1])?.review_status,'published');
    });
    await isolated('one business audit failure rolls back its proposal and remains retryable without repeating successful rows',async(service,transaction)=>{
      const preview=await service.preview(actor,input()),trigger=`qa_bulk_audit_${randomUUID().replaceAll('-','')}`;
      await transaction.raw(`CREATE FUNCTION ${trigger}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.entity_type='product_group_revision' AND NEW.new_value->'patch'->'child_edit'->>'variant_id'='${variants[0]}' THEN RAISE EXCEPTION 'qa bulk business audit failure'; END IF; RETURN NEW; END $$; CREATE TRIGGER ${trigger} BEFORE INSERT ON audit_log FOR EACH ROW EXECUTE FUNCTION ${trigger}()`);
      const first=await service.apply(actor,preview.id,{variant_ids:variants});assert.equal(first.counts.failed,1);assert.equal(first.counts.pending_review,14);
      assert.equal(Number((await transaction('product_group_revision').where({product_group_id:group}).count('* as total').first())!.total),14);
      await transaction.raw(`DROP TRIGGER ${trigger} ON audit_log; DROP FUNCTION ${trigger}()`);
      const retry=await service.apply(actor,preview.id,{variant_ids:variants});assert.equal(retry.counts.failed,0);assert.equal(retry.counts.pending_review,15);
      assert.equal(Number((await transaction('product_group_revision').where({product_group_id:group}).count('* as total').first())!.total),15);
    });
    await isolated('foreign targets, actor ownership, request-key reuse and immutable previews cannot bypass confirmation',async(service,transaction)=>{
      const raw=input(),preview=await service.preview(actor,raw);
      await assert.rejects(service.preview(actor,{...raw,attribute_value:'250 W'}),{code:'BULK_REQUEST_KEY_REUSED'});
      await assert.rejects(service.apply(actor,preview.id,{variant_ids:[randomUUID()]}),{code:'VALIDATION_ERROR'});
      await assert.rejects(service.read(reviewer,preview.id),{code:'NOT_FOUND'});
      await assert.rejects(transaction.transaction(async attempt=>{await attempt('product_variant_attribute_bulk').where({id:preview.id}).update({preview:JSON.stringify([])});}),/immutable/);
      assert.equal(Number((await transaction('product_group_revision').where({product_group_id:group}).count('* as total').first())!.total),0);
    });
    throw new Rollback();
  }),Rollback);}finally{await db.destroy();}
});

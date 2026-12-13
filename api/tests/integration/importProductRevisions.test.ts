import 'reflect-metadata';
import {strict as assert} from 'node:assert';
import {test} from 'node:test';
import {randomUUID} from 'node:crypto';
import knex from 'knex';
import {createDatabaseConfig} from '../../src/config/database';
import type {KnexService} from '../../src/db/knex.service';
import {ProductRevisionService} from '../../src/modules/product-group/productRevision.service';
import {submitImportProductRevision,loadImportProductSource,type ImportProductEdit} from '../../src/modules/import-workspace/importProductRevision';
import {productChildFingerprint} from '../../src/modules/product-group/productChildRevisionPolicy';
import {revisionBlockedSql} from '../../src/modules/product-group/productRevisionSql';
import {makeImportField} from '../../src/modules/import-workspace/importFieldPolicy';

test('import aggregate revision preserves live data, source scope and atomic publication',async suite=>{
  assert.match(process.env.DATABASE_NAME??'',/_qa_nia_\d{13}$/);assert.equal(process.env.AI_PROVIDER,'openai');assert.equal(process.env.AI_LIVE_REQUESTS_ENABLED,'true');
  const db=knex(createDatabaseConfig());class Rollback extends Error{}
  try{await assert.rejects(db.transaction(async trx=>{
    const group=randomUUID(),ids=[randomUUID(),randomUUID()].sort(),actor=randomUUID(),reviewer=randomUUID(),role=randomUUID(),batch=randomUUID();
    const category=await trx('product_category as c').join('product_category as p','p.id','c.parent_id').where({'c.status':'active','p.status':'active'}).whereNull('c.deleted_at').whereNull('p.deleted_at').whereNull('p.parent_id').first('c.id');assert.ok(category);
    const image=await trx('file_metadata').whereNull('deleted_at').where('mime_type','like','image/%').first('id');assert.ok(image);
    await trx('import_batch').insert({id:batch,source_file_name:'qa-aggregate.xlsx',source_file_id:image.id,status:'applied'});
    await trx('admin_role').insert({id:role,code:`qa_import_fields_${role}`,name:'QA import product editor',status:'active'});
    const permissions=await trx('admin_permission').whereIn('code',['import.read','import.apply','import.review','product_group.read','product_group.update','product_variant.read','product_variant.update']).select('id','code');assert.equal(permissions.length,7);await trx('admin_role_permission').insert(permissions.map(row=>({admin_role_id:role,admin_permission_id:row.id})));
    const superRole=await trx('admin_role').where({code:'super_admin'}).first('id');assert.ok(superRole);
    await trx('admin_user').insert([{id:actor,email:`${actor}@qa.invalid`,display_name:'QA import editor',password_hash:'not-a-login-hash',status:'active'},{id:reviewer,email:`${reviewer}@qa.invalid`,display_name:'QA import reviewer',password_hash:'not-a-login-hash',status:'active'}]);await trx('admin_user_role').insert([{admin_user_id:actor,admin_role_id:role},{admin_user_id:reviewer,admin_role_id:superRole.id}]);
    await trx('product_group').insert({id:group,name:'QA import reviewed product',slug:`qa-import-revision-${group}`,category_id:category.id,thumbnail_file_id:image.id,short_description:'Approved description',status:'active',review_status:'approved',publish_status:'published'});
    await trx('product_variant').insert(ids.map((id,index)=>({id,product_group_id:group,sku:`PRIVATE-${id}`,model_code:`00Ab-C-${index}-${id}`,variant_name:`QA maker ${index}`,public_price_mode:'public_price',public_price_amount:100000,status:'active',review_status:'approved',publish_status:'published'})));
    const attributes=await trx('variant_attribute').insert(ids.flatMap(id=>[{product_variant_id:id,attribute_name:'Công suất',attribute_value:'100 W',display_order:10},{product_variant_id:id,attribute_name:'Power Factor',attribute_value:'0.95',display_order:20}])).returning('*');
    const edit=():ImportProductEdit=>({version:1,source_batch_id:batch,preview_id:randomUUID(),reviewed_by:actor,group_id:group,values:{short_description:'Reviewed new description'},variants:ids.map(id=>({variant_id:id,values:{public_price_mode:'public_price',public_price_amount:200000},attributes:attributes.filter(row=>row.product_variant_id===id&&row.attribute_name==='Công suất').map(row=>({record_id:row.id,attribute_name:row.attribute_name,attribute_value:'150 W',display_order:row.display_order}))}))});
    async function submit(transaction:typeof trx){
      const input=edit(),common={pending_id:randomUUID(),group_id:group,model_code:null,source_header:null,normalized:null},fields=[makeImportField({...common,target_id:group,property:'short_description',label:'Mô tả',before:'Approved description',incoming:input.values.short_description!,command:{kind:'group',target_id:group,property:'short_description',value:input.values.short_description!}})];
      for(const variant of input.variants){fields.push(makeImportField({...common,pending_id:variant.variant_id,target_id:variant.variant_id,property:'public_price',label:'Giá',before:{public_price_mode:'public_price',public_price_amount:100000},incoming:{public_price_mode:'public_price',public_price_amount:200000},command:{kind:'price',target_id:variant.variant_id,value:{public_price_mode:'public_price',public_price_amount:200000}}}));for(const attribute of variant.attributes)fields.push(makeImportField({...common,pending_id:variant.variant_id,target_id:variant.variant_id,property:`attribute:${attribute.attribute_name}`,label:attribute.attribute_name,before:'100 W',incoming:attribute.attribute_value,command:{kind:'attribute',target_id:variant.variant_id,...attribute}}));}
      await transaction('import_field_preview').insert({id:input.preview_id,import_batch_id:batch,actor_id:actor,request_key:randomUUID(),source_fingerprint:'0'.repeat(64),snapshot:JSON.stringify({fields}),selected_keys:JSON.stringify(fields.map(field=>field.key)),status:'reviewed',reviewed_by:actor,reviewed_at:transaction.fn.now(),expires_at:transaction.raw("clock_timestamp()+interval '30 minutes'")});const outcome=await submitImportProductRevision(transaction,input,actor);await transaction('import_field_preview').where({id:input.preview_id}).update({status:'applied',result:'{}',version:2});return outcome;
    }
    async function isolated(name:string,body:(transaction:typeof trx)=>Promise<void>){await suite.test(name,async()=>assert.rejects(trx.transaction(async transaction=>{await body(transaction);throw new Rollback();}),Rollback));}
    await isolated('one complete diff queues without touching public values and another authorized actor publishes every selected field together',async transaction=>{
      const before=await loadImportProductSource(transaction,group,ids),outcome=await submit(transaction);assert.equal(outcome.kind,'pending_review');if(outcome.kind!=='pending_review')assert.fail();
      assert.equal(productChildFingerprint(await loadImportProductSource(transaction,group,ids)),productChildFingerprint(before));assert.equal((await transaction('product_group_revision').where({product_group_id:group})).length,1);
      const service=new ProductRevisionService({db:transaction}as unknown as KnexService);await assert.rejects(service.decide(group,outcome.revision.id,actor,'publish'),{code:'AUTH_FORBIDDEN'});
      await service.decide(group,outcome.revision.id,reviewer,'publish');const after=await loadImportProductSource(transaction,group,ids);assert.equal(after.group.short_description,'Reviewed new description');
      for(const row of after.variants){assert.equal(Number(row.variant.public_price_amount),200000);assert.equal(row.variant.model_code,before.variants.find(old=>old.variant.id===row.variant.id)!.variant.model_code);assert.equal(row.variant.sku,before.variants.find(old=>old.variant.id===row.variant.id)!.variant.sku);assert.equal(row.rows.find(attr=>attr.attribute_name==='Công suất')!.attribute_value,'150 W');assert.equal(row.rows.find(attr=>attr.attribute_name==='Power Factor')!.attribute_value,'0.95');}
      assert.equal((await service.decide(group,outcome.revision.id,reviewer,'publish')).replayed,true);
    });
    await isolated('aggregate SQL stale state matches publication and group-only readers receive neither model snapshots nor revisions',async transaction=>{
      const outcome=await submit(transaction);if(outcome.kind!=='pending_review')assert.fail();
      const blocked=async()=>{const row=await transaction('product_group_revision as revision').join('product_group as g','g.id','revision.product_group_id').where('revision.id',outcome.revision.id).select({blocked:revisionBlockedSql(transaction,'revision','g')}).first();return row.blocked;};
      assert.equal(await blocked(),false);await transaction('admin_role_permission').where({admin_role_id:role,admin_permission_id:permissions.find(row=>row.code==='product_variant.read')!.id}).delete();
      assert.equal((await new ProductRevisionService({db:transaction}as unknown as KnexService).list(group,actor)).items.length,0);
      await transaction('variant_attribute').where({product_variant_id:ids[0],attribute_name:'Công suất'}).update({attribute_value:'300 W'});assert.equal(await blocked(),true);
      await assert.rejects(new ProductRevisionService({db:transaction}as unknown as KnexService).decide(group,outcome.revision.id,reviewer,'publish'),{code:'AUTH_FORBIDDEN'});
    });
    await isolated('a source changed after submission blocks publication without changing other selected values',async transaction=>{
      const outcome=await submit(transaction);if(outcome.kind!=='pending_review')assert.fail();await transaction('variant_attribute').where({product_variant_id:ids[0],attribute_name:'Công suất'}).update({attribute_value:'300 W'});
      await assert.rejects(new ProductRevisionService({db:transaction}as unknown as KnexService).decide(group,outcome.revision.id,reviewer,'publish'),{code:'PRODUCT_REVISION_STALE'});assert.equal((await transaction('product_group').where({id:group}).first()).short_description,'Approved description');assert.equal(Number((await transaction('product_variant').where({id:ids[1]}).first()).public_price_amount),100000);
    });
    await isolated('failure of the final publication audit rolls back all model, group and attribute changes',async transaction=>{
      const outcome=await submit(transaction);if(outcome.kind!=='pending_review')assert.fail();const before=await loadImportProductSource(transaction,group,ids),trigger=`qa_import_final_${randomUUID().replaceAll('-','')}`;
      await transaction.raw(`CREATE FUNCTION ${trigger}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.entity_type='product_group_revision' AND NEW.entity_id='${outcome.revision.id}' AND NEW.new_value->>'status'='published' THEN RAISE EXCEPTION 'QA final import publication audit'; END IF; RETURN NEW; END $$; CREATE TRIGGER ${trigger} BEFORE INSERT ON audit_log FOR EACH ROW EXECUTE FUNCTION ${trigger}()`);
      await assert.rejects(new ProductRevisionService({db:transaction}as unknown as KnexService).decide(group,outcome.revision.id,reviewer,'publish'),/QA final import publication audit/);assert.equal(productChildFingerprint(await loadImportProductSource(transaction,group,ids)),productChildFingerprint(before));assert.equal((await transaction('product_group_revision').where({id:outcome.revision.id}).first()).status,'pending_review');
    });
    throw new Rollback();
  }),Rollback);}finally{await db.destroy();}
});

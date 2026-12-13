import 'reflect-metadata';
import {strict as assert} from 'node:assert';
import {test} from 'node:test';
import {randomUUID} from 'node:crypto';
import knex from 'knex';
import {createDatabaseConfig} from '../../src/config/database';
import type {KnexService} from '../../src/db/knex.service';
import type {CurrentUser} from '../../src/common/auth/auth.types';
import {LogicUserReferenceRepository} from '../../src/common/users/logic-user-reference.repository';
import {AuthRepository} from '../../src/modules/auth/auth.repository';
import {ImportWorkspaceRepository} from '../../src/modules/import-workspace/import-workspace.repository';
import {ImportWorkspaceService} from '../../src/modules/import-workspace/import-workspace.service';
import {loadSources} from '../../src/modules/operations/operationsSources';
import {OperationsWork} from '../../src/modules/operations/operationsWork';

test('import updates preserve existing identity and interpret empty workbook prices as keep',async suite=>{
  assert.match(process.env.DATABASE_NAME??'',/_qa_nia_\d{13}$/);assert.equal(process.env.AI_PROVIDER,'openai');assert.equal(process.env.AI_LIVE_REQUESTS_ENABLED,'true');
  const db=knex(createDatabaseConfig());class Rollback extends Error{}
  try{await assert.rejects(db.transaction(async trx=>{
    const group=randomUUID(),variant=randomUUID(),batch=randomUUID(),pendingGroup=randomUUID(),pendingVariant=randomUUID(),code=`QA-IMPORT-${randomUUID()}`,model=`00Ab-C-${randomUUID()}`,internal=`LEGACY-PRIVATE-${randomUUID()}`;
    const category=await trx('product_category as c').join('product_category as p','p.id','c.parent_id').where({'c.status':'active','p.status':'active'}).whereNull('c.deleted_at').whereNull('p.deleted_at').whereNull('p.parent_id').first('c.id','c.name','p.name as main_name');assert.ok(category);
    const user=await trx('admin_user as u').join('admin_user_role as ur','ur.admin_user_id','u.id').join('admin_role as r','r.id','ur.admin_role_id').where({'r.code':'super_admin','u.status':'active'}).whereNull('u.deleted_at').whereNotNull('u.logic_user_id').first('u.id','u.email','u.display_name','u.status','u.logic_user_id');assert.ok(user);
    const actor={...user,...await new AuthRepository({db:trx}as unknown as KnexService).getUserAccess(user.id)}as CurrentUser;
    const file=await trx('file_metadata').whereNull('deleted_at').first('id');assert.ok(file);
    await trx('product_group').insert({id:group,name:`QA preserve ${group}`,slug:`qa-import-preserve-${group}`,category_id:category.id,short_description:'Keep database description',status:'active',review_status:'draft',publish_status:'unpublished'});
    await trx('product_variant').insert({id:variant,product_group_id:group,external_code:code,sku:internal,model_code:model,variant_name:'QA existing model',public_price_mode:'public_price',public_price_amount:123456,status:'active',review_status:'draft',publish_status:'unpublished'});
    await trx('variant_attribute').insert({product_variant_id:variant,attribute_name:'Power Factor',attribute_value:'0.95'});
    const mapping={category_main_column:'Danh mục chính',category_sub_column:'Danh mục con',product_group_column:'Nhóm',product_variant_column:'Biến thể',brand_column:null,short_description_column:'Mô tả',group_external_code_column:null,variant_external_code_column:'Liên kết',sku_column:null,model_code_column:'Model',public_price_column:'Giá',spec_columns:[],attribute_columns:[],ignored_columns:[]};
    await trx('import_batch').insert({id:batch,batch_name:'QA preservation',source_file_name:'qa-preserve.xlsx',source_file_id:file.id,uploaded_by:user.logic_user_id,status:'ready_to_apply',total_rows:1,column_mapping:JSON.stringify(mapping)});
    await trx('pending_product_group').insert({id:pendingGroup,import_batch_id:batch,external_code:`QA-G-${group}`,product_name:`QA preserve ${group}`,main_category_name:category.main_name,category_name:category.name,short_description:null,status:'approved',mapped_official_id:group});
    await trx('pending_variant').insert({id:pendingVariant,import_batch_id:batch,pending_product_group_id:pendingGroup,external_code:code,sku:`STSKU-NEW-${randomUUID()}`,model_code:model,variant_name:'QA existing model',public_price_mode:'contact_for_quote',public_price_amount:null,status:'approved',mapped_official_id:variant});
    await trx('raw_data').insert({import_batch_id:batch,row_number:2,external_code:code,raw_content:JSON.stringify({source_row_number:2,cells:{Model:model,Giá:'', 'Mô tả':''}})});
    async function reviewedApply(service:ImportWorkspaceService){const preview=await service.createFieldPreview(batch,actor,randomUUID());const reviewed=await service.reviewFieldPreview(batch,actor,preview.id,preview.version,preview.fields.filter(field=>field.state==='changed').map(field=>field.key));return service.applyImportBatch(batch,actor,{preview_id:reviewed.id,expected_version:reviewed.version});}
    async function isolated(name:string,body:(scope:{transaction:typeof trx;service:ImportWorkspaceService})=>Promise<void>){await suite.test(name,async()=>assert.rejects(trx.transaction(async transaction=>{const connection={db:transaction}as unknown as KnexService;await body({transaction,service:new ImportWorkspaceService(new ImportWorkspaceRepository(connection),new LogicUserReferenceRepository(connection))});throw new Rollback();}),Rollback));}
    await isolated('a mapped empty price cell never clears an existing public price or description',async({transaction,service})=>{
      await assert.rejects(service.applyImportBatch(batch,actor),{code:'IMPORT_FIELD_REVIEW_REQUIRED'});
      const result=await reviewedApply(service);assert.equal(result.applied,true);
      const events=await transaction('business_event').where({source_module:'import',source_record_id:batch,type:'applied'});assert.equal(events.length,1);assert.equal(events[0].actor_id,actor.id);assert.equal((await transaction('event_outbox').where({event_id:events[0].id})).length,1);
      const saved=await transaction('product_variant').where({id:variant}).first();assert.equal(saved.public_price_mode,'public_price');assert.equal(Number(saved.public_price_amount),123456);
      assert.equal((await transaction('product_group').where({id:group}).first()).short_description,'Keep database description');
    });
    await isolated('missing price mapping and legacy staging without a raw cell do not imply price deletion',async({transaction,service})=>{
      await transaction('import_batch').where({id:batch}).update({column_mapping:JSON.stringify({...mapping,public_price_column:null})});await transaction('raw_data').where({import_batch_id:batch}).delete();
      await reviewedApply(service);const saved=await transaction('product_variant').where({id:variant}).first();assert.equal(saved.public_price_mode,'public_price');assert.equal(Number(saved.public_price_amount),123456);
    });
    await isolated('a nonempty reviewed price updates as a pair while existing SKU, manufacturer model and PF remain intact',async({transaction,service})=>{
      await transaction('raw_data').where({import_batch_id:batch}).update({raw_content:JSON.stringify({source_row_number:2,cells:{Model:model,Giá:'234567'}})});await transaction('pending_variant').where({id:pendingVariant}).update({public_price_mode:'public_price',public_price_amount:234567});
      await reviewedApply(service);const saved=await transaction('product_variant').where({id:variant}).first();assert.equal(Number(saved.public_price_amount),234567);assert.equal(saved.public_price_mode,'public_price');assert.equal(saved.sku,internal);assert.equal(saved.model_code,model);assert.equal(saved.external_code,code);
      assert.equal((await transaction('variant_attribute').where({product_variant_id:variant,attribute_name:'Power Factor'}).first()).attribute_value,'0.95');
    });
    await isolated('a near model cannot overwrite a mapped manufacturer identity; the whole apply transaction rolls back',async({transaction,service})=>{
      await transaction('pending_variant').where({id:pendingVariant}).update({model_code:model.toUpperCase()});
      await assert.rejects(service.applyImportBatch(batch,actor),{code:'IMPORT_VARIANT_IDENTITY_CHANGED'});
      const saved=await transaction('product_variant').where({id:variant}).first();assert.equal(saved.sku,internal);assert.equal(saved.model_code,model);assert.equal((await transaction('import_batch').where({id:batch}).first()).status,'ready_to_apply');assert.equal((await transaction('pending_product_group').where({id:pendingGroup}).first()).status,'approved');assert.equal((await transaction('import_mapping').where({import_batch_id:batch})).length,0);
      await assert.rejects(service.applyImportBatch(batch,actor),{code:'IMPORT_VARIANT_IDENTITY_CHANGED'});const failures=await transaction('business_event').where({source_module:'import',source_record_id:batch,type:'apply_failed'});assert.equal(failures.length,1);assert.ok(!JSON.stringify(failures[0].payload).includes(internal));assert.equal((await transaction('event_outbox').where({event_id:failures[0].id})).length,1);const source=(await loadSources(transaction,'import',[batch])).get(batch)!;assert.equal(Reflect.get(source,'latest_failure_event_id'),failures[0].id);assert.ok(source.blocker_reason?.includes('áp dụng'));const work=new OperationsWork({db:transaction}as unknown as KnexService),blocked=await work.list(actor.id,{source:'import',view:'blocked',q:'QA preservation'});assert.ok(blocked.items.some(row=>row.source_record_id===batch));
      // A real review cycle may return to the same source values. A later
      // failed attempt must then become the current blocker, not reuse history
      // from before that review; identical retries within this cycle stay one.
      await service.reviewTransition(batch,{target_status:'in_review'},actor);
      await service.reviewTransition(batch,{target_status:'ready_to_apply'},actor);
      assert.equal((await loadSources(transaction,'import',[batch])).get(batch)!.latest_failure_event_id,null);
      for(let attempt=0;attempt<2;attempt++)await assert.rejects(service.applyImportBatch(batch,actor),{code:'IMPORT_VARIANT_IDENTITY_CHANGED'});
      const later=await transaction('business_event').where({source_module:'import',source_record_id:batch,type:'apply_failed'}).orderBy('sequence','desc');
      assert.equal(later.length,2);assert.notEqual(later[0].id,failures[0].id);
      assert.equal((await loadSources(transaction,'import',[batch])).get(batch)!.latest_failure_event_id,later[0].id);
      assert.ok((await work.list(actor.id,{source:'import',view:'blocked',q:'QA preservation'})).items.some(row=>row.source_record_id===batch));
      await service.reviewTransition(batch,{target_status:'ready_to_apply',pending_variants:[{id:pendingVariant,status:'approved',model_code:model}]},actor);assert.equal((await loadSources(transaction,'import',[batch])).get(batch)!.latest_failure_event_id,null);await reviewedApply(service);assert.equal((await transaction('import_batch').where({id:batch}).first()).status,'applied');assert.ok(!(await work.list(actor.id,{source:'import',view:'blocked',q:'QA preservation'})).items.some(row=>row.source_record_id===batch));assert.equal((await transaction('product_variant').where({id:variant}).first()).sku,internal);
    });
    throw new Rollback();
  }),Rollback);}finally{await db.destroy();}
});

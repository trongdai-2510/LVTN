import 'reflect-metadata';
import {strict as assert} from 'node:assert';
import {test} from 'node:test';
import {randomUUID} from 'node:crypto';
import knex from 'knex';
import {createDatabaseConfig} from '../../src/config/database';
import type {KnexService} from '../../src/db/knex.service';
import {ProductComparisonService} from '../../src/modules/product-selection/productComparison.service';
test('public comparison resolves exact public models, rejects invalid group scope, and revalidates publication',async suite=>{
  assert.match(process.env.DATABASE_NAME??'',/_qa_nia_\d{13}$/);assert.equal(process.env.AI_PROVIDER,'openai');assert.equal(process.env.AI_LIVE_REQUESTS_ENABLED,'true');
  const db=knex(createDatabaseConfig());class Rollback extends Error{}
  try{await assert.rejects(db.transaction(async trx=>{
    const category=await trx('product_category').where({status:'active'}).whereNull('parent_id').whereNull('deleted_at').first('id');assert.ok(category);
    const groupId=randomUUID(),emptyId=randomUUID(),a=randomUUID(),b=randomUUID();
    await trx('product_group').insert([groupId,emptyId].map(id=>({id,name:`QA compare ${id}`,slug:`qa-compare-${id}`,category_id:category.id,status:'active',review_status:'approved',publish_status:'published'})));
    await trx('product_variant').insert([a,b].map((id,i)=>({id,product_group_id:groupId,sku:`PRIVATE-STSKU-${id}`,model_code:`RealModel-${i}-${id}`,variant_name:`QA configuration ${i}`,status:'active',review_status:'approved',publish_status:'published'})));
    await trx('variant_attribute').insert({id:randomUUID(),product_variant_id:a,attribute_name:'IP',attribute_value:'IP65',display_order:0});
    const specsGroup=randomUUID();await trx('spec_group').insert({id:specsGroup,product_group_id:emptyId,group_name:'QA shared',sort_order:0});await trx('product_spec').insert({id:randomUUID(),spec_group_id:specsGroup,spec_name:'Vật liệu',spec_value:'Steel',sort_order:0});
    const service=new ProductComparisonService({db:trx} as unknown as KnexService);
    await suite.test('exact IDs/full models survive without exposing the internal SKU; union keeps the missing IP cell empty',async()=>{
      const result=await service.resolve({items:[{scope:'variant',id:a},{scope:'variant',id:b}]});assert.equal(result.items.length,2);assert.equal(result.items[0].product_variant_id,a);assert.equal(result.items[0].model_code,`RealModel-0-${a}`);assert.ok(!JSON.stringify(result).includes('PRIVATE-STSKU'));const row=result.rows.find(row=>row.cells[0].text==='IP65');assert.ok(row);assert.equal(row.cells[1].text,'');
    });
    await suite.test('a group with public variants requires exact model selection; a group without models exposes only shared scope',async()=>{
      await assert.rejects(service.resolve({items:[{scope:'group',id:groupId}]}),{code:'COMPARISON_VARIANT_REQUIRED'});
      const result=await service.resolve({items:[{scope:'group',id:emptyId}]});assert.equal(result.items[0].product_variant_id,null);assert.equal(result.items[0].scope_label,'Thông tin chung – chưa có mã cụ thể');assert.equal(result.rows[0].cells[0].text,'Steel');
    });
    await suite.test('hidden or removed selections are returned as unavailable, never silently replaced',async()=>{
      await trx('product_variant').where({id:a}).update({publish_status:'unpublished'});
      const result=await service.resolve({items:[{scope:'variant',id:a},{scope:'variant',id:b}]});assert.equal(result.items.length,1);assert.equal(result.items[0].product_variant_id,b);assert.equal(result.unavailable[0].id,a);
      await trx('product_group').where({id:groupId}).update({deleted_at:trx.fn.now()});assert.equal((await service.resolve({items:[{scope:'variant',id:b}]})).items.length,0);
    });
    await suite.test('input boundaries reject duplicates, four columns, unknown fields and invalid IDs',async()=>{
      for(const input of [{items:Array(4).fill({scope:'variant',id:b})},{items:[{scope:'variant',id:b},{scope:'variant',id:b}]},{items:[{scope:'variant',id:'bad'}]},{items:[{scope:'variant',id:b,sql:'select 1'}]},{items:[],extra:true}])await assert.rejects(service.resolve(input),{code:'VALIDATION_ERROR'});
    });
    throw new Rollback();
  }),Rollback);}finally{await db.destroy();}
});

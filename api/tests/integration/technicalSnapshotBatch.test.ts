import 'reflect-metadata';
import {strict as assert} from 'node:assert';
import {test} from 'node:test';
import {randomUUID} from 'node:crypto';
import knex from 'knex';
import {createDatabaseConfig} from '../../src/config/database';
import type {KnexService} from '../../src/db/knex.service';
import {TechnicalSpecRepository} from '../../src/modules/technical-specs/technicalSpec.repository';
import {buildTechnicalFacts} from '../../src/modules/technical-specs/technicalFacts';

test('batch technical snapshots preserve exact model-bound sources and verification',async suite=>{
  assert.match(process.env.DATABASE_NAME??'',/_qa_nia_\d{13}$/);assert.equal(process.env.AI_PROVIDER,'openai');assert.equal(process.env.AI_LIVE_REQUESTS_ENABLED,'true');
  const db=knex(createDatabaseConfig());class Rollback extends Error{}
  try{await assert.rejects(db.transaction(async trx=>{
    const category=await trx('product_category').where({status:'active'}).whereNull('parent_id').whereNull('deleted_at').first('id'),reviewer=await trx('admin_user').where({status:'active'}).whereNull('deleted_at').first('id');assert.ok(category&&reviewer);
    const group=randomUUID(),a=randomUUID(),b=randomUUID(),shared=randomUUID(),container=randomUUID(),attribute=randomUUID();
    await trx('product_group').insert({id:group,name:'QA batch sources',slug:`qa-batch-${group}`,category_id:category.id,status:'active',review_status:'approved',publish_status:'published'});
    await trx('product_variant').insert([a,b].map((id,i)=>({id,product_group_id:group,sku:`PRIVATE-${id}`,model_code:`00MiXeD-${i}`,variant_name:`Model ${i}`,status:'active',review_status:'approved',publish_status:'published'})));
    await trx('variant_attribute').insert([{id:attribute,product_variant_id:a,attribute_name:'Công suất',attribute_value:'12 W',display_order:3},{id:randomUUID(),product_variant_id:b,attribute_name:'Công suất',attribute_value:'24 W',display_order:0}]);
    await trx('spec_group').insert({id:container,product_group_id:group,group_name:'Shared',sort_order:0});await trx('product_spec').insert({id:shared,spec_group_id:container,spec_name:'IP',spec_value:'IP65',sort_order:0});
    const variantContainer=randomUUID();await trx('variant_spec_group').insert({id:variantContainer,product_variant_id:a,group_name:'Model facts',sort_order:0});await trx('variant_spec').insert({id:randomUUID(),variant_spec_group_id:variantContainer,spec_name:'Điện áp',spec_value:'230 V',sort_order:0});
    const repository=new TechnicalSpecRepository({db:trx}as unknown as KnexService);
    await suite.test('batch matches ordinary snapshots including timestamps, scoped rules, containers and latest reviews',async()=>{
      const before=await repository.snapshot(a,trx),facts=buildTechnicalFacts(before.binding,before.sources,before.rules,before.reviews),source=facts.find(fact=>fact.source.id===shared)!;
      await trx('technical_spec_review').insert({id:randomUUID(),request_key:randomUUID(),product_variant_id:a,source_kind:'product_spec',source_id:shared,source_fingerprint:source.source_fingerprint,parsed_snapshot:JSON.stringify(source.parsed),decision:'verified',reviewer_id:reviewer.id});
      const expected=await Promise.all([a,b].map(id=>repository.snapshot(id,trx)));let queries=0;const count=()=>queries++;trx.on('query',count);
      const actual=await repository.snapshotMany([a,b],trx);trx.removeListener('query',count);assert.ok(queries<=9,`batch issued ${queries} queries`);
      for(let index=0;index<2;index++){assert.deepEqual(actual.get([a,b][index]),expected[index]);assert.deepEqual(buildTechnicalFacts(actual.get([a,b][index])!.binding,actual.get([a,b][index])!.sources,actual.get([a,b][index])!.rules,actual.get([a,b][index])!.reviews),buildTechnicalFacts(expected[index].binding,expected[index].sources,expected[index].rules,expected[index].reviews));}
      assert.equal(actual.get(b)!.reviews.length,0);assert.equal(actual.get(a)!.reviews.length,1);
    });
    await suite.test('visibility and container changes invalidate the same fingerprints as single-model reads',async()=>{
      await trx('product_variant').where({id:b}).update({publish_status:'unpublished'});await trx('spec_group').where({id:container}).update({updated_at:trx.raw("updated_at+interval '0.000001 second'")});
      const actual=await repository.snapshotMany([a,b],trx);assert.equal(actual.get(b)!.binding.public_eligible,false);assert.deepEqual(actual.get(a),await repository.snapshot(a,trx));
    });
    await suite.test('one model exceeding source limits is explicitly incomplete and never borrows another model sources',async()=>{
      await trx('variant_attribute').insert(Array.from({length:401},(_,index)=>({id:randomUUID(),product_variant_id:a,attribute_name:`Extra ${index}`,attribute_value:'1',display_order:index+10})));
      const actual=await repository.snapshotMany([a,b],trx);assert.equal(actual.get(a)!.is_complete,false);assert.equal(actual.get(a)!.sources.length,400);assert.equal(actual.get(b)!.is_complete,true);assert.deepEqual(actual.get(a),await repository.snapshot(a,trx));
      await assert.rejects(repository.snapshotMany(Array(101).fill(a),trx),{code:'VALIDATION_ERROR'});
    });
    throw new Rollback();
  }),Rollback);}finally{await db.destroy();}
});

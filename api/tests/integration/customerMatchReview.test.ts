import 'reflect-metadata';
import {strict as assert} from 'node:assert';
import {test} from 'node:test';
import {randomUUID} from 'node:crypto';
import knex from 'knex';
import {createDatabaseConfig} from '../../src/config/database';
import type {KnexService} from '../../src/db/knex.service';
import {PublicRepository} from '../../src/modules/public/public.repository';
import {CustomerMatchService} from '../../src/modules/request-work/customerMatch.service';
test('human customer link confirmation rechecks permissions, source/profile versions, immutable evidence and retry identity',async suite=>{
  assert.match(process.env.DATABASE_NAME??'',/_qa_nia_\d{13}$/);assert.equal(process.env.AI_PROVIDER,'openai');assert.equal(process.env.AI_LIVE_REQUESTS_ENABLED,'true');
  const db=knex(createDatabaseConfig());class Rollback extends Error{}
  try{await assert.rejects(db.transaction(async trx=>{
    const bound={db:trx} as unknown as KnexService,service=new CustomerMatchService(bound),publicRepo=new PublicRepository(bound);
    const superRole=await trx('admin_role').where({code:'super_admin'}).first('id'),role=randomUUID(),admin=randomUUID(),viewer=randomUUID(),customerA=randomUUID(),customerB=randomUUID(),name=`QA match ${randomUUID()}`;
    await trx('admin_role').insert({id:role,code:`qa_match_${role}`,name:'QA matching reader',status:'active'});
    await trx('admin_user').insert([admin,viewer].map(id=>({id,email:`${id}@qa.invalid`,display_name:'QA matching actor',password_hash:'not-a-login-hash',status:'active'})));
    await trx('admin_user_role').insert([{admin_user_id:admin,admin_role_id:superRole.id},{admin_user_id:viewer,admin_role_id:role}]);
    const permissions=await trx('admin_permission').whereIn('code',['contact.read','customer.read']).select('id');await trx('admin_role_permission').insert(permissions.map(p=>({admin_role_id:role,admin_permission_id:p.id})));
    await trx('customer_profile').insert([{id:customerA,full_name:name,phone:'0901111111',email:'matching-a@qa.invalid'},{id:customerB,full_name:name,phone:'0902222222',email:'matching-b@qa.invalid'}]);
    const source=await publicRepo.createPublicContactRequest({full_name:name,phone:'0901111111',email:'matching-b@qa.invalid',company_name:null,message:'QA mixed identifiers',source_page:'/qa',ip_address:null,user_agent:null});
    let detail=await service.read('contact',source.id,viewer);
    await suite.test('source/customer readers can inspect candidates without permission to confirm a binding',async()=>{
      assert.equal(detail.review?.status,'pending');assert.equal(detail.candidates.length,2);
      await assert.rejects(service.resolve('contact',source.id,viewer,{customer_id:customerA,expected_profile_fingerprint:detail.candidates.find(row=>row.id===customerA)!.fingerprint,expected_version:detail.request_version,request_key:randomUUID(),confirmed:true}),{code:'AUTH_FORBIDDEN'});
    });
    await suite.test('source or customer revocation removes review access immediately',async()=>{
      const p=await trx('admin_permission').where({code:'customer.read'}).first('id');await trx('admin_role_permission').where({admin_role_id:role,admin_permission_id:p.id}).delete();await assert.rejects(service.read('contact',source.id,viewer),{code:'AUTH_FORBIDDEN'});await trx('admin_role_permission').insert({admin_role_id:role,admin_permission_id:p.id});
    });
    await suite.test('changed profile fingerprints and missing human confirmation fail before a source link is saved',async()=>{
      await assert.rejects(service.resolve('contact',source.id,admin,{customer_id:customerA,expected_profile_fingerprint:'0'.repeat(64),expected_version:detail.request_version,request_key:randomUUID(),confirmed:true}),{code:'CUSTOMER_MATCH_PROFILE_CHANGED'});
      await assert.rejects(service.resolve('contact',source.id,admin,{customer_id:customerA,expected_profile_fingerprint:detail.candidates[0].fingerprint,expected_version:detail.request_version,request_key:randomUUID(),confirmed:false}),{code:'VALIDATION_ERROR'});
      assert.equal((await trx('contact_request').where({id:source.id}).first('customer_id')).customer_id,null);
    });
    await suite.test('failure in the enclosing transaction rolls back link, review, event and audit together',async()=>{
      class ForcedFailure extends Error{}
      const selected=detail.candidates.find(row=>row.id===customerA)!,key=randomUUID();
      await assert.rejects(trx.transaction(async forced=>{const nested=new CustomerMatchService({db:forced} as unknown as KnexService);await nested.resolve('contact',source.id,admin,{customer_id:customerA,expected_profile_fingerprint:selected.fingerprint,expected_version:detail.request_version,request_key:key,confirmed:true});throw new ForcedFailure();}),ForcedFailure);
      assert.equal((await trx('contact_request').where({id:source.id}).first('customer_id')).customer_id,null);
      assert.equal((await trx('customer_match_review').where({id:detail.review!.id}).first('status')).status,'pending');
      assert.equal(Number((await trx('business_event').where({source_record_id:source.id,type:'customer_link_confirmed'}).count('* as total').first())!.total),0);
      assert.equal(Number((await trx('audit_log').where({entity_type:'customer_match_review',entity_id:detail.review!.id}).count('* as total').first())!.total),0);
      assert.equal(Number((await trx('request_mutation').where({actor_id:admin,request_key:key}).count('* as total').first())!.total),0);
    });
    await suite.test('one confirmed link and its retry preserve both profiles and record one event/audit',async()=>{
      detail=await service.read('contact',source.id,admin);const selected=detail.candidates.find(row=>row.id===customerA)!;
      const input={customer_id:customerA,expected_profile_fingerprint:selected.fingerprint,expected_version:detail.request_version,request_key:randomUUID(),confirmed:true};
      const first=await service.resolve('contact',source.id,admin,input),again=await service.resolve('contact',source.id,admin,input);assert.equal(first.replayed,false);assert.equal(again.replayed,true);
      assert.equal((await trx('contact_request').where({id:source.id}).first('customer_id')).customer_id,customerA);
      assert.equal(Number((await trx('business_event').where({source_record_id:source.id,type:'customer_link_confirmed'}).count('* as total').first())!.total),1);
      assert.equal((await trx('customer_profile').where({id:customerA}).first('email')).email,'matching-a@qa.invalid');assert.equal((await trx('customer_profile').where({id:customerB}).first('phone')).phone,'0902222222');
      await assert.rejects(service.resolve('contact',source.id,admin,{...input,customer_id:customerB}),{code:'REQUEST_KEY_CONFLICT'});
      await assert.rejects(trx('customer_match_review').where({id:detail.review!.id}).update({reason:'insufficient_identifiers'}),/immutable/);
    });
    throw new Rollback();
  }),Rollback);}finally{await db.destroy();}
});

test('two independent PostgreSQL actors cannot confirm two different profiles for one pending request',async()=>{
  assert.match(process.env.DATABASE_NAME??'',/_qa_nia_\d{13}$/);assert.equal(process.env.AI_PROVIDER,'openai');assert.equal(process.env.AI_LIVE_REQUESTS_ENABLED,'true');
  const db=knex(createDatabaseConfig()),bound={db} as unknown as KnexService,service=new CustomerMatchService(bound),actors=[randomUUID(),randomUUID()],customers=[randomUUID(),randomUUID()],name=`QA match race ${randomUUID()}`;let sourceId:string|undefined;
  try{
    const role=await db('admin_role').where({code:'super_admin'}).first('id');
    await db('admin_user').insert(actors.map(id=>({id,email:`${id}@qa.invalid`,display_name:'QA match race actor',password_hash:'not-a-login-hash',status:'active'})));await db('admin_user_role').insert(actors.map(id=>({admin_user_id:id,admin_role_id:role.id})));
    await db('customer_profile').insert(customers.map((id,i)=>({id,full_name:name,phone:`090${i}111111`,email:`race-${i}@qa.invalid`})));
    const request=await new PublicRepository(bound).createPublicContactRequest({full_name:name,phone:'0900111111',email:'race-1@qa.invalid',company_name:null,message:'QA real concurrent identity confirmation',source_page:'/qa',ip_address:null,user_agent:null});sourceId=request.id;
    const detail=await service.read('contact',sourceId,actors[0]);assert.equal(detail.candidates.length,2);
    const attempts=await Promise.allSettled(actors.map((actor,i)=>service.resolve('contact',sourceId!,actor,{customer_id:customers[i],expected_profile_fingerprint:detail.candidates.find(row=>row.id===customers[i])!.fingerprint,expected_version:detail.request_version,request_key:randomUUID(),confirmed:true})));
    assert.equal(attempts.filter(result=>result.status==='fulfilled').length,1);assert.equal((attempts.find(result=>result.status==='rejected') as PromiseRejectedResult).reason.code,'CUSTOMER_MATCH_ALREADY_RESOLVED');
    assert.ok(customers.includes((await db('contact_request').where({id:sourceId}).first('customer_id')).customer_id));assert.equal(Number((await db('business_event').where({source_record_id:sourceId,type:'customer_link_confirmed'}).count('* as total').first())!.total),1);
  }finally{
    if(sourceId)await db('contact_request').where({id:sourceId}).delete();
    await db('customer_profile').whereIn('id',customers).delete();await db('admin_user').whereIn('id',actors).update({status:'locked'});await db.destroy();
  }
});

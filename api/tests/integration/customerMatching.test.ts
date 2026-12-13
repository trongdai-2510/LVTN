import 'reflect-metadata';
import {strict as assert} from 'node:assert';
import {test} from 'node:test';
import {randomUUID} from 'node:crypto';
import knex from 'knex';
import {createDatabaseConfig} from '../../src/config/database';
import type {KnexService} from '../../src/db/knex.service';
import {PublicRepository} from '../../src/modules/public/public.repository';

test('customer matching preserves ambiguous contact identity for human review instead of first-match merging',async suite=>{
  assert.match(process.env.DATABASE_NAME??'',/_qa_nia_\d{13}$/);assert.equal(process.env.AI_PROVIDER,'openai');assert.equal(process.env.AI_LIVE_REQUESTS_ENABLED,'true');
  const db=knex(createDatabaseConfig());class Rollback extends Error{}
  try{await assert.rejects(db.transaction(async trx=>{
    const repository=new PublicRepository({db:trx} as unknown as KnexService),name=`QA identity ${randomUUID()}`,a=randomUUID(),b=randomUUID();
    await trx('customer_profile').insert([{id:a,full_name:name,phone:'0901111111',email:'qa-a@example.invalid',company_name:'Existing A'},{id:b,full_name:name,phone:'0902222222',email:'qa-b@example.invalid',company_name:'Existing B'}]);
    const submit=async(phone:string,email:string)=>{const result=await repository.createPublicContactRequest({full_name:name,phone,email,company_name:'New public claim',message:`QA identity submission ${randomUUID()}`,source_page:'/qa',ip_address:null,user_agent:null});return trx('contact_request').where({id:result.id}).first('id','customer_id');};
    await suite.test('two different identifier matches leave the request unlinked and never mutate either profile',async()=>{
      const row=await submit('0901111111','qa-b@example.invalid');assert.equal(row.customer_id,null);
      assert.equal((await trx('customer_profile').where({id:a}).first('email','company_name')).email,'qa-a@example.invalid');
      assert.equal((await trx('customer_profile').where({id:b}).first('phone','company_name')).phone,'0902222222');
      assert.equal(Number((await trx('customer_profile').where({full_name:name}).count('* as total').first())!.total),2);
    });
    await suite.test('one consistent normalized identity can link without inventing a profile',async()=>{assert.equal((await submit('090 111 1111','QA-A@EXAMPLE.INVALID')).customer_id,a);});
    await suite.test('a matching phone and a contradictory existing email requires human review',async()=>{assert.equal((await submit('0901111111','different@example.invalid')).customer_id,null);});
    await suite.test('the same name with entirely different contact identifiers remains a separate customer',async()=>{const row=await submit('0903333333','qa-c@example.invalid');assert.ok(row.customer_id);assert.ok(![a,b].includes(row.customer_id));assert.equal(Number((await trx('customer_profile').where({full_name:name}).count('* as total').first())!.total),3);});
    await suite.test('an archived profile can be linked but a public claim cannot restore or enrich its fields',async()=>{
      const archived=randomUUID(),archivedName=name+' archived',deleted='2026-01-01T00:00:00Z';
      await trx('customer_profile').insert({id:archived,full_name:archivedName,email:'archived@qa.invalid',phone:null,company_name:'Existing archived company',deleted_at:deleted});
      const source=await repository.createPublicContactRequest({full_name:archivedName,phone:'0909999999',email:'ARCHIVED@QA.INVALID',company_name:'Unverified public company',message:'QA archived customer identity',source_page:'/qa',ip_address:null,user_agent:null});
      assert.equal((await trx('contact_request').where({id:source.id}).first('customer_id')).customer_id,archived);
      const after=await trx('customer_profile').where({id:archived}).first('deleted_at','phone','company_name');assert.equal(new Date(after.deleted_at).toISOString(),new Date(deleted).toISOString());assert.equal(after.phone,null);assert.equal(after.company_name,'Existing archived company');
    });
    throw new Rollback();
  }),Rollback);}finally{await db.destroy();}
});

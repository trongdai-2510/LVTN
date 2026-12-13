import 'reflect-metadata';
import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { randomUUID } from 'node:crypto';
import knex from 'knex';
import { createDatabaseConfig } from '../../src/config/database';
import { KnexService } from '../../src/db/knex.service';
import { CustomerRepository } from '../../src/modules/customer/customer.repository';
import { CustomerService } from '../../src/modules/customer/customer.service';
import type { CurrentUser } from '../../src/common/auth/auth.types';

test('customer source summaries, histories and records require current source permissions', async suite => {
  assert.match(process.env.DATABASE_NAME ?? '', /_qa_nia_\d{13}$/);
  assert.equal(process.env.AI_PROVIDER,'openai'); assert.equal(process.env.AI_LIVE_REQUESTS_ENABLED,'true');
  const db=knex(createDatabaseConfig()); class ExpectedRollback extends Error {}
  try {
    await assert.rejects(db.transaction(async trx => {
      const roleId=randomUUID(), userId=randomUUID(), customerId=randomUUID();
      await trx('admin_role').insert({id:roleId,code:`qa_customer_${roleId.slice(0,8)}`,name:'QA customer permission boundary',status:'active'});
      await trx('admin_user').insert({id:userId,email:`${userId}@qa.invalid`,display_name:'QA customer reader',password_hash:'not-a-login-hash',status:'active'});
      await trx('admin_user_role').insert({admin_user_id:userId,admin_role_id:roleId});
      async function grant(code:string){const p=await trx('admin_permission').where({code}).first('id');assert.ok(p);await trx('admin_role_permission').insert({admin_role_id:roleId,admin_permission_id:p.id}).onConflict(['admin_role_id','admin_permission_id']).ignore();}
      async function revoke(code:string){const p=await trx('admin_permission').where({code}).first('id');await trx('admin_role_permission').where({admin_role_id:roleId,admin_permission_id:p.id}).delete();}
      await grant('customer.read');
      await trx('customer_profile').insert({id:customerId,full_name:'QA private customer'});
      await trx('contact_request').insert({id:randomUUID(),customer_id:customerId,full_name:'QA contact private',phone:'0901234567',message:'Private contact source',status:'new'});
      const quoteId=randomUUID();await trx('quote_request').insert({id:quoteId,customer_id:customerId,full_name:'QA quote private',phone:'0901234567',message:'Private quote source',status:'new'});
      const group=await trx('product_group').first('id');
      await trx('quote_item').insert([1,2].map(quantity=>({quote_request_id:quoteId,product_group_id:group.id,quantity,quantity_raw:String(quantity),quantity_state:'confirmed'})));
      const service=new CustomerService(new CustomerRepository({db:trx} as unknown as KnexService));
      const user:CurrentUser={id:userId,email:'',display_name:'QA',status:'active',roles:['qa_custom'],permissions:['customer.read','contact.read','quote.read']};
      const detail=()=>Reflect.apply(service.getCustomerDetail,service,[customerId,user]);
      await suite.test('customer.read alone cannot expose request rows or counts',async()=>{const r=await detail();assert.deepEqual(r.contacts,[]);assert.deepEqual(r.quotes,[]);assert.deepEqual(r.interactions,[]);assert.equal(r.summary.contact_count,null);assert.equal(r.summary.quote_count,null);});
      await grant('contact.read');
      await suite.test('a current contact grant exposes contacts while quotes stay hidden',async()=>{const r=await detail();assert.equal(r.contacts.length,1);assert.equal(r.quotes.length,0);assert.equal(r.summary.contact_count,1);assert.equal(r.summary.quote_count,null);assert.ok(!JSON.stringify(r).includes('Private quote source'));});
      await grant('quote.read');
      await suite.test('two quote items still count as one related request',async()=>{const r=await detail();assert.equal(r.quotes.length,1);assert.equal(r.summary.quote_count,1);});
      await revoke('contact.read');
      await suite.test('revoked source access takes effect despite a stale caller permission snapshot',async()=>{const r=await detail();assert.equal(r.contacts.length,0);assert.equal(r.quotes.length,1);assert.ok(!JSON.stringify(r).includes('Private contact source'));});
      await revoke('customer.read');
      await suite.test('customer permission revocation rejects the full view',async()=>{await assert.rejects(detail(),{code:'AUTH_FORBIDDEN'});});
      throw new ExpectedRollback();
    }),ExpectedRollback);
  } finally {await db.destroy();}
});

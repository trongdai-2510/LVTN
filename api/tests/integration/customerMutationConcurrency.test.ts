import 'reflect-metadata';
import {strict as assert} from 'node:assert';
import {test} from 'node:test';
import {randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import knex from 'knex';
import {createDatabaseConfig} from '../../src/config/database';
import type {KnexService} from '../../src/db/knex.service';
import type {CurrentUser} from '../../src/common/auth/auth.types';
import {CustomerRepository} from '../../src/modules/customer/customer.repository';
import {CustomerService} from '../../src/modules/customer/customer.service';
import {CustomerMatchService} from '../../src/modules/request-work/customerMatch.service';

test('customer optimistic writes serialize; permanent deletion cannot deadlock a source reader',{timeout:30000},async()=>{
  assert.match(process.env.DATABASE_NAME??'',/_qa_nia_\d{13}$/);assert.equal(process.env.AI_PROVIDER,'openai');assert.equal(process.env.AI_LIVE_REQUESTS_ENABLED,'true');
  const db=knex(createDatabaseConfig()),actorId=randomUUID(),customerId=randomUUID(),contactId=randomUUID();
  const actor:CurrentUser={id:actorId,email:'',display_name:'QA',status:'active',roles:[],permissions:[]};
  const connection={db}as unknown as KnexService,service=new CustomerService(new CustomerRepository(connection));
  let release!:()=>void,ready!:()=>void,pidReady!:(pid:number)=>void;
  const locked=new Promise<void>(resolve=>{ready=resolve;}),proceed=new Promise<void>(resolve=>{release=resolve;}),deletePid=new Promise<number>(resolve=>{pidReady=resolve;});
  let reader:Promise<unknown>|undefined,deletion:Promise<unknown>|undefined;
  try{
    const role=await db('admin_role').where({code:'super_admin'}).first('id');assert.ok(role);
    await db('admin_user').insert({id:actorId,email:`${actorId}@qa.invalid`,display_name:'QA concurrent customer',password_hash:'not-a-login-hash',status:'active'});await db('admin_user_role').insert({admin_user_id:actorId,admin_role_id:role.id});
    await db('customer_profile').insert({id:customerId,full_name:'QA customer concurrency'});
    const original=await service.getCustomerDetail(customerId,actor);
    const writes=await Promise.allSettled(['First writer','Second writer'].map(full_name=>service.updateCustomer(customerId,{full_name,expected_fingerprint:original.customer_edit_fingerprint},actor)));
    assert.equal(writes.filter(result=>result.status==='fulfilled').length,1);assert.equal(writes.filter(result=>result.status==='rejected'&&result.reason.code==='CUSTOMER_SOURCE_CHANGED').length,1);
    assert.equal(Number((await db('audit_log').where({entity_type:'customer_profile',entity_id:customerId,action:'update'}).count('* as total').first())!.total),1);
    await db('customer_profile').where({id:customerId}).update({deleted_at:db.fn.now()});
    await db('contact_request').insert({id:contactId,customer_id:customerId,full_name:'QA archived source',phone:'0901234567',message:'QA archived contact',status:'new',deleted_at:db.fn.now()});
    const archived=await service.getCustomerDetail(customerId,actor);
    reader=db.transaction(async trx=>{
      await trx('contact_request').where({id:contactId}).forShare().first('id');ready();await proceed;
      return new CustomerMatchService({db:trx}as unknown as KnexService).read('contact',contactId,actorId);
    });reader.catch(()=>ready());await locked;
    deletion=db.transaction(async trx=>{
      pidReady(Number((await trx.raw('select pg_backend_pid() as pid')).rows[0].pid));
      return new CustomerService(new CustomerRepository({db:trx}as unknown as KnexService)).permanentlyDeleteCustomer(customerId,actor,{expected_fingerprint:archived.customer_edit_fingerprint});
    });deletion.catch(()=>release());
    const pid=await deletePid;let waiting=false;
    for(let attempt=0;attempt<120;attempt++){if((await db.raw('select pg_blocking_pids(?) as blockers',[pid])).rows[0].blockers.length){waiting=true;break;}await delay(25);}
    assert.equal(waiting,true,'Deletion must actually wait for the source reader');release();
    const outcomes=await Promise.allSettled([reader,deletion]);assert.deepEqual(outcomes.map(result=>result.status==='fulfilled'?'fulfilled':result.reason?.code??'rejected'),['fulfilled','fulfilled']);
    assert.equal(await db('customer_profile').where({id:customerId}).first(),undefined);assert.equal((await db('contact_request').where({id:contactId}).first('customer_id')).customer_id,null);
  }finally{
    release();await Promise.allSettled([reader,deletion].filter((value):value is Promise<unknown>=>!!value));
    await db.transaction(async trx=>{await trx('contact_request').where({id:contactId}).delete();await trx('customer_profile').where({id:customerId}).delete();await trx('audit_log').where({actor_id:actorId}).delete();await trx('admin_user_role').where({admin_user_id:actorId}).delete();await trx('admin_user').where({id:actorId}).delete();});await db.destroy();
  }
});

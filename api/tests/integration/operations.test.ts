import 'reflect-metadata';
import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { randomUUID } from 'node:crypto';
import knex from 'knex';
import { createDatabaseConfig } from '../../src/config/database';
import type { KnexService } from '../../src/db/knex.service';
import { appendRequestEvent } from '../../src/modules/request-work/requestEvents';
import { OperationsWorker } from '../../src/modules/operations/operationsWorker';
import { OperationsInbox } from '../../src/modules/operations/operationsInbox';
import { OperationsStream } from '../../src/modules/operations/operationsStream';
import { OperationsConfig } from '../../src/modules/operations/operationsConfig';
import * as jwt from 'jsonwebtoken';
import { getEnv } from '../../src/config/env';
import { OperationsWork } from '../../src/modules/operations/operationsWork';

test('operations: committed outbox, leases, current responsibility and independent inbox state', async suite => {
  assert.match(process.env.DATABASE_NAME ?? '', /_qa_nia_\d{13}$/);
  assert.equal(process.env.AI_PROVIDER, 'openai'); assert.equal(process.env.AI_LIVE_REQUESTS_ENABLED, 'true');
  const db = knex(createDatabaseConfig()), connection = { db } as unknown as KnexService;
  const worker = new OperationsWorker(connection), inbox = new OperationsInbox(connection);
  const stream=new OperationsStream(connection),config=new OperationsConfig(connection);
  const work=new OperationsWork(connection);
  const owner = randomUUID(), other = randomUUID(), author = randomUUID(), role = randomUUID(), source = randomUUID();
  const eventIds: string[] = [];
  let logicId: number;
  async function emit(type='status_changed', actor=author) {
    const id = await db.transaction(trx => appendRequestEvent(trx,'contact',source,type,actor,{next_assignee:logicId})); eventIds.push(id); return id;
  }
  async function deliver(id:string) { const jobs = await worker.claim(10,[id]); assert.equal(jobs.length,1); await worker.process(jobs[0]); }
  try {
    await db('admin_role').insert({id:role,code:`qa_ops_${role}`,name:'QA operations role',status:'active'});
    const perms = await db('admin_permission').whereIn('code',['contact.read','contact.update_status']).select('id');
    await db('admin_role_permission').insert(perms.map(p=>({admin_role_id:role,admin_permission_id:p.id})));
    await db('admin_user').insert([owner,other,author].map(id=>({id,email:`${id}@qa.invalid`,display_name:'QA operations',password_hash:'not-a-login-hash',status:'active'})));
    await db('admin_user_role').insert([owner,other,author].map(id=>({admin_user_id:id,admin_role_id:role})));
    logicId=(await db('admin_user').where({id:owner}).first('logic_user_id')).logic_user_id;
    await db('contact_request').insert({id:source,full_name:'QA private operations title',phone:'0901234567',message:'QA operations body',status:'new',assigned_to:logicId});
    await suite.test('work list derives current responsibility and exact source totals; a locked owner creates a dispatch blocker',async()=>{
      const mine=await work.list(owner,{source:'contact',q:'QA private operations title'});assert.equal(mine.items.length,1);assert.equal(mine.pagination.total,1);assert.equal(mine.items[0].source_record_id,source);
      assert.equal((await work.list(other,{source:'contact',view:'available',q:'QA private operations title'})).items.length,0);
      const permission=await db('admin_permission').where({code:'contact.assign'}).first('id');
      await db('admin_role_permission').insert({admin_role_id:role,admin_permission_id:permission.id});
      await db('admin_user').where({id:owner}).update({status:'locked'});
      const blocked=await work.list(author,{view:'blocked',source:'contact',q:'QA private operations title'});assert.equal(blocked.items.length,1);assert.equal(blocked.items[0].work_state,'blocked');
      await db('admin_user').where({id:owner}).update({status:'active'});
      assert.equal((await work.list(author,{view:'blocked',source:'contact',q:'QA private operations title'})).items.length,0);
      await db('contact_request').where({id:source}).update({assigned_to:null});
      const version=(await db('contact_request').where({id:source}).first('version')).version;
      const results=await Promise.allSettled([work.claim(owner,'contact',source,{expected_version:version}),work.claim(other,'contact',source,{expected_version:version})]);
      assert.equal(results.filter(result=>result.status==='fulfilled').length,1);assert.equal((results.find(result=>result.status==='rejected') as PromiseRejectedResult).reason.code,'WORK_ALREADY_CLAIMED');
      await db('contact_request').where({id:source}).update({assigned_to:logicId});
      await db('admin_role_permission').where({admin_role_id:role,admin_permission_id:permission.id}).delete();
    });
    let notificationId: string;
    await suite.test('rollback creates neither event nor outbox',async()=>{
      class Rollback extends Error {}
      const before=Number((await db('business_event').where({source_record_id:source}).count('* as total').first())!.total);
      await assert.rejects(db.transaction(async trx=>{await appendRequestEvent(trx,'contact',source,'created',author);throw new Rollback();}),Rollback);
      assert.equal(Number((await db('business_event').where({source_record_id:source}).count('* as total').first())!.total),before);
    });
    await suite.test('worker delivery is idempotent and only targets responsible eligible users',async()=>{
      const id=await emit('assignee_changed');const jobs=await worker.claim(10,[id]);assert.equal(jobs.length,1);
      await worker.process(jobs[0]);await worker.process(jobs[0]);
      const list=await inbox.list(owner,{});assert.equal(list.items.length,1);assert.equal(list.unread_count,1);notificationId=list.items[0].id;
      assert.equal((await inbox.list(other,{})).items.length,0);
      assert.equal(Number((await db('operations_notification').where({event_id:id}).count('* as total').first())!.total),1);
      assert.equal((await db('event_outbox').where({event_id:id}).first('state')).state,'completed');
    });
    await suite.test('reading and archiving never mutate business status or version',async()=>{
      const before=await db('contact_request').where({id:source}).first('status','version');
      await inbox.update(owner,notificationId,{read:true});assert.equal((await inbox.list(owner,{})).unread_count,0);
      await inbox.update(owner,notificationId,{archived:true});assert.equal((await inbox.list(owner,{})).items.length,0);
      assert.equal((await inbox.list(owner,{archived:'true'})).items.length,1);
      assert.deepEqual(await db('contact_request').where({id:source}).first('status','version'),before);
      await assert.rejects(inbox.update(other,notificationId,{read:true}),{code:'NOT_FOUND'});
    });
    await suite.test('expired lease cannot publish; a reclaimed job publishes exactly once',async()=>{
      const id=await emit();const [stale]=await worker.claim(10,[id]);
      await db('event_outbox').where({event_id:id}).update({lease_until:db.raw("clock_timestamp()-interval '1 second'")});
      await worker.process(stale);assert.equal(Number((await db('operations_notification').where({event_id:id}).count('* as total').first())!.total),0);
      await deliver(id);assert.equal(Number((await db('operations_notification').where({event_id:id}).count('* as total').first())!.total),1);
    });
    await suite.test('reassignment hides saved cards from the former owner immediately',async()=>{
      const otherLogic=(await db('admin_user').where({id:other}).first('logic_user_id')).logic_user_id;
      await db('contact_request').where({id:source}).update({assigned_to:otherLogic});
      assert.equal((await inbox.list(owner,{})).unread_count,0);assert.equal((await inbox.list(owner,{archived:'true'})).items.length,0);
      logicId=otherLogic;await deliver(await emit('assignee_changed'));assert.equal((await inbox.list(other,{})).items.length,1);
    });
    await suite.test('revocation filters count, list and writes without trusting the login snapshot',async()=>{
      const p=await db('admin_permission').where({code:'contact.read'}).first('id');
      const current=await inbox.list(other,{});assert.equal(current.unread_count,1);
      await db('admin_role_permission').where({admin_role_id:role,admin_permission_id:p.id}).delete();
      const hidden=await inbox.list(other,{});assert.equal(hidden.unread_count,0);assert.ok(!JSON.stringify(hidden).includes('private operations'));
      await assert.rejects(inbox.update(other,current.items[0].id,{read:true}),{code:'NOT_FOUND'});
      await deliver(await emit());assert.equal((await inbox.list(other,{})).items.length,0);
      await db('admin_role_permission').insert({admin_role_id:role,admin_permission_id:p.id});
    });
    await suite.test('locked account is rejected and no ordinary self notification is emitted',async()=>{
      const id=await emit('status_changed',other);await deliver(id);
      assert.equal(Number((await db('operations_notification').where({event_id:id}).count('* as total').first())!.total),0);
      await db('admin_user').where({id:other}).update({status:'locked'});await assert.rejects(inbox.list(other,{}),{code:'AUTH_FORBIDDEN'});
      await deliver(await emit());await db('admin_user').where({id:other}).update({status:'active'});
    });
    await suite.test('preferences suppress optional delivery, and invalid filters fail predictably',async()=>{
      await inbox.preferences(other,{source_module:'contact',enabled:false});
      const id=await emit();await deliver(id);assert.equal(Number((await db('operations_notification').where({event_id:id}).count('* as total').first())!.total),0);
      await assert.rejects(inbox.list(other,{before:'9223372036854775808'}),{code:'VALIDATION_ERROR'});
      await assert.rejects(inbox.list(other,{source:'arbitrary_sql'}),{code:'VALIDATION_ERROR'});
    });
    await suite.test('retry backoff is durable and poison events stop after a bounded attempt count',async()=>{
      const id=await emit();const [job]=await worker.claim(1,[id]);await worker.fail(job);
      const row=await db('event_outbox').where({event_id:id}).first();assert.equal(row.state,'pending');assert.equal(row.error_code,'DELIVERY_FAILED');assert.equal((await worker.claim(1,[id])).length,0);
      await db('event_outbox').where({event_id:id}).update({attempts:7,available_at:db.fn.now()});const [last]=await worker.claim(1,[id]);await worker.fail(last);
      assert.equal((await db('event_outbox').where({event_id:id}).first('state')).state,'failed');
    });
    await suite.test('SSE snapshot verifies expiry, session revision and current source permissions',async()=>{
      const account=await db('admin_user').where({id:other}).first('updated_at');
      const token=jwt.sign({sub:other,revision:new Date(account.updated_at).getTime()},getEnv().jwt.accessSecret,{expiresIn:60});
      const first=await stream.snapshot(other,token);assert.equal(typeof first.revision,'string');assert.ok(!JSON.stringify(first).includes('private operations'));
      const permission=await db('admin_permission').where({code:'contact.read'}).first('id');
      await db('admin_role_permission').where({admin_role_id:role,admin_permission_id:permission.id}).delete();
      const revoked=await stream.snapshot(other,token);assert.equal(revoked.unread_count,0);assert.notEqual(first.revision,revoked.revision);
      await db('admin_role_permission').insert({admin_role_id:role,admin_permission_id:permission.id});
      await assert.rejects(stream.snapshot(other,jwt.sign({sub:other,revision:0},getEnv().jwt.accessSecret,{expiresIn:60})),{code:'AUTH_UNAUTHORIZED'});
      await assert.rejects(stream.snapshot(other,jwt.sign({sub:other,revision:0},getEnv().jwt.accessSecret,{expiresIn:-1})),{code:'AUTH_UNAUTHORIZED'});
      await assert.rejects(stream.snapshot(owner,token),{code:'AUTH_UNAUTHORIZED'});
    });
    await suite.test('rule capability is independent of source read; activation and concurrent edits require explicit confirmation/version',async()=>{
      await assert.rejects(config.list(other),{code:'AUTH_FORBIDDEN'});
      const p=await db('admin_permission').where({code:'operations.manage_rules'}).first('id');
      await db('admin_role_permission').insert({admin_role_id:role,admin_permission_id:p.id});
      const rule={name:'QA configured dispatch',source_module:'contact',event_types:['created'],strategy:'dispatchers',recipient_ids:[],priority:'info',active:false};
      const saved=await config.save(other,'notification',{rule});assert.equal(saved.active,false);
      await assert.rejects(config.save(other,'notification',{rule:{...rule,strategy:'assignee',active:true}}),{code:'OPERATIONS_CONFIG_INVALID'});
      await assert.rejects(config.save(other,'notification',{rule:{...rule,strategy:'assignee',active:true},expected_version:1},saved.id),{code:'OPERATIONS_CONFIG_INVALID'});
      const activated=await config.save(other,'notification',{rule:{...rule,strategy:'assignee',active:true},expected_version:1,confirmed_activation:true},saved.id);assert.equal(activated.version,2);
      await assert.rejects(config.save(other,'notification',{rule,expected_version:1},saved.id),{code:'OPERATIONS_RULE_CONFLICT'});
      await config.save(other,'notification',{rule:{...rule,strategy:'assignee'},expected_version:2},saved.id);
      await db('admin_role_permission').where({admin_role_id:role,admin_permission_id:p.id}).delete();
    });
  } finally {
    await worker.onModuleDestroy();
    await db('contact_request').where({id:source}).delete();
    await db('admin_user').whereIn('id',[owner,other,author]).update({status:'locked'});
    await db.destroy();
  }
});

import 'reflect-metadata';
import {strict as assert} from 'node:assert';
import {test} from 'node:test';
import {randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import knex,{type Knex} from 'knex';
import {createDatabaseConfig} from '../../src/config/database';
import type {KnexService} from '../../src/db/knex.service';
import type {CurrentUser} from '../../src/common/auth/auth.types';
import {AdminUserService} from '../../src/modules/admin-user/admin-user.service';
import {AdminUserRepository} from '../../src/modules/admin-user/admin-user.repository';
import {AdminRoleService} from '../../src/modules/admin-role/admin-role.service';
import {AdminRoleRepository} from '../../src/modules/admin-role/admin-role.repository';
import {AuthRepository} from '../../src/modules/auth/auth.repository';

test('security access writes serialize with revocation and role assignment without partial grants or missing receipts',{timeout:40000},async suite=>{
  assert.match(process.env.DATABASE_NAME??'',/_qa_nia_\d{13}$/);assert.equal(process.env.AI_PROVIDER,'openai');assert.equal(process.env.AI_LIVE_REQUESTS_ENABLED,'true');
  const db=knex(createDatabaseConfig()),admin=randomUUID(),owner=randomUUID(),other=randomUUID(),role=randomUUID(),nextRole=randomUUID(),ids=[admin,owner,other];
  const services=(connection:Knex|Knex.Transaction)=>{const service={db:connection}as unknown as KnexService;return{users:new AdminUserService(new AdminUserRepository(service),service),roles:new AdminRoleService(new AdminRoleRepository(service),service)};};
  async function waitBlocked(pid:number){for(let n=0;n<120;n++){if((await db.raw('select pg_blocking_pids(?) as blockers',[pid])).rows[0].blockers.length)return;await delay(25);}assert.fail('The competing access write must actually block on a principal lock');}
  let release:()=>void=()=>{},jobs:Promise<unknown>[]=[];
  try{
    const superRole=await db('admin_role').where({code:'super_admin'}).first('id');assert.ok(superRole);
    await db('admin_role').insert([role,nextRole].map(id=>({id,code:`qa_security_race_${id}`,name:'QA security concurrent role',status:'active'})));
    await db('admin_user').insert(ids.map(id=>({id,email:`${id}@qa.invalid`,display_name:'QA security concurrent account',password_hash:'NOT_A_LOGIN_HASH',status:'active'})));
    await db('admin_user_role').insert(ids.map(id=>({admin_user_id:id,admin_role_id:id===admin?superRole.id:role})));
    const actor={...await db('admin_user').where({id:admin}).first(),...await new AuthRepository({db}as unknown as KnexService).getUserAccess(admin)}as CurrentUser;
    for(const change of ['locked','role']as const)await suite.test(`cached administrator is denied after ${change} revocation commits while the write waits`,async()=>{
      let ready!:()=>void,pidReady!:(pid:number)=>void;const locked=new Promise<void>(resolve=>{ready=resolve;}),proceed=new Promise<void>(resolve=>{release=resolve;}),pid=new Promise<number>(resolve=>{pidReady=resolve;});
      const locker=db.transaction(async trx=>{await trx('admin_role').whereIn('id',[superRole.id,role]).orderBy('id').forUpdate().select('id');ready();await proceed;if(change==='locked')await trx('admin_user').where({id:admin}).update({status:'locked'});else await trx('admin_user_role').where({admin_user_id:admin}).update({admin_role_id:role});});locker.catch(()=>ready());await locked;
      const write=db.transaction(async trx=>{pidReady(Number((await trx.raw('select pg_backend_pid() as pid')).rows[0].pid));return services(trx).users.updateUserStatus(owner,{status:'locked'},actor);});jobs=[locker,write];write.catch(()=>release());await waitBlocked(await pid);release();
      const [committed,denied]=await Promise.allSettled(jobs);assert.equal(committed.status,'fulfilled');assert.equal(denied.status,'rejected');if(denied.status==='rejected')assert.ok(['AUTH_FORBIDDEN','ACCESS_CHANGED','PERMISSION_DENIED'].includes(denied.reason.code),denied.reason.message);
      assert.equal((await db('admin_user').where({id:owner}).first('status')).status,'active');assert.equal(Number((await db('business_event').where({source_module:'account'}).whereIn('source_record_id',ids).count('* as total').first())!.total),0);
      await db('admin_user').where({id:admin}).update({status:'active'});await db('admin_user_role').where({admin_user_id:admin}).update({admin_role_id:superRole.id});jobs=[];
    });
    await suite.test('a permission update and a competing assignment both commit in order, with an exact receipt for each actual change',async()=>{
      let ready!:()=>void,pidReady!:(pid:number)=>void;const locked=new Promise<void>(resolve=>{ready=resolve;}),proceed=new Promise<void>(resolve=>{release=resolve;}),pid=new Promise<number>(resolve=>{pidReady=resolve;});
      const permissionWrite=db.transaction(async trx=>{await trx('admin_role').whereIn('id',[superRole.id,role,nextRole]).orderBy('id').forUpdate().select('id');ready();await proceed;return services(trx).roles.updateRolePermissions(role,{permission_codes:['ai.use']},actor);});permissionWrite.catch(()=>ready());await locked;
      const assignment=db.transaction(async trx=>{pidReady(Number((await trx.raw('select pg_backend_pid() as pid')).rows[0].pid));return services(trx).users.updateUser(owner,{role_ids:[nextRole]},actor);});jobs=[permissionWrite,assignment];assignment.catch(()=>release());await waitBlocked(await pid);release();
      const outcomes=await Promise.allSettled(jobs);assert.deepEqual(outcomes.map(result=>result.status==='fulfilled'?'fulfilled':result.reason?.code),['fulfilled','fulfilled']);
      assert.equal((await db('admin_user_role').where({admin_user_id:owner}).first('admin_role_id')).admin_role_id,nextRole);
      const facts=await db('business_event').where({source_module:'account'}).whereIn('source_record_id',[owner,other]).orderBy('sequence');assert.equal(facts.length,3);assert.deepEqual(facts.filter(row=>row.type==='account_permissions_changed').map(row=>row.source_record_id).sort(),[owner,other].sort());assert.equal(facts.at(-1)!.type,'account_role_changed');assert.equal(facts.at(-1)!.source_record_id,owner);
      const receipts=await db('operations_notification as n').join('operations_notification_recipient as r','r.notification_id','n.id').whereIn('n.event_id',facts.map(row=>row.id)).select('n.source_record_id','r.admin_user_id','n.mandatory');assert.equal(receipts.length,3);assert.ok(receipts.every(row=>row.source_record_id===row.admin_user_id&&row.mandatory));jobs=[];
    });
  }finally{release();await Promise.allSettled(jobs);await db('admin_user').whereIn('id',ids).update({status:'locked'});await db('admin_user_role').whereIn('admin_user_id',ids).delete();await db('admin_role').whereIn('id',[role,nextRole]).update({status:'inactive'});await db.destroy();}
});

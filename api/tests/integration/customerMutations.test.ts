import 'reflect-metadata';
import {strict as assert} from 'node:assert';
import {test} from 'node:test';
import {randomUUID} from 'node:crypto';
import knex,{type Knex} from 'knex';
import {createDatabaseConfig} from '../../src/config/database';
import type {KnexService} from '../../src/db/knex.service';
import type {CurrentUser} from '../../src/common/auth/auth.types';
import {CustomerRepository} from '../../src/modules/customer/customer.repository';
import {CustomerService} from '../../src/modules/customer/customer.service';

test('customer writes use current grants, exact confirmed source and atomic audit',async suite=>{
  assert.match(process.env.DATABASE_NAME??'',/_qa_nia_\d{13}$/);assert.equal(process.env.AI_PROVIDER,'openai');assert.equal(process.env.AI_LIVE_REQUESTS_ENABLED,'true');
  const db=knex(createDatabaseConfig());class Rollback extends Error{}
  try{await assert.rejects(db.transaction(async trx=>{
    const actorId=randomUUID(),role=randomUUID(),customerId=randomUUID();
    await trx('admin_role').insert({id:role,code:`qa_customer_write_${role}`,name:'QA customer writer',status:'active'});
    await trx('admin_user').insert({id:actorId,email:`${actorId}@qa.invalid`,display_name:'QA customer writer',password_hash:'not-a-login-hash',status:'active'});
    await trx('admin_user_role').insert({admin_user_id:actorId,admin_role_id:role});
    const codes=['customer.read','customer.create','customer.update','customer.archive','customer.restore'];
    const permissions=await trx('admin_permission').whereIn('code',codes).select('id','code');assert.equal(permissions.length,codes.length);
    await trx('admin_role_permission').insert(permissions.map(row=>({admin_role_id:role,admin_permission_id:row.id})));
    await trx('customer_profile').insert({id:customerId,full_name:'QA unchanged customer',phone:'0901234567',email:`${customerId}@qa.invalid`});
    const actor:CurrentUser={id:actorId,email:'',display_name:'QA',status:'active',roles:['super_admin'],permissions:codes};
    const service=(transaction:Knex.Transaction)=>new CustomerService(new CustomerRepository({db:transaction}as unknown as KnexService));
    const read=async(transaction:Knex.Transaction)=>await service(transaction).getCustomerDetail(customerId,actor)as unknown as {customer_edit_fingerprint:string;customer:{id:string;full_name:string;deleted_at:unknown}};
    async function isolated(name:string,body:(transaction:Knex.Transaction)=>Promise<void>){await suite.test(name,async()=>assert.rejects(trx.transaction(async transaction=>{await body(transaction);throw new Rollback();}),Rollback));}
    await isolated('a revoked update grant cannot be replaced by a cached Super Admin role',async transaction=>{
      const source=await read(transaction),permission=permissions.find(row=>row.code==='customer.update')!;
      await transaction('admin_role_permission').where({admin_role_id:role,admin_permission_id:permission.id}).delete();
      const mutation={full_name:'Forbidden edit',expected_fingerprint:source.customer_edit_fingerprint};
      await assert.rejects(service(transaction).updateCustomer(customerId,mutation,actor),{code:'AUTH_FORBIDDEN'});
      assert.equal((await transaction('customer_profile').where({id:customerId}).first()).full_name,'QA unchanged customer');
    });
    await isolated('missing or stale source confirmation cannot overwrite a newer customer profile',async transaction=>{
      await assert.rejects(service(transaction).updateCustomer(customerId,{full_name:'No confirmation'},actor),{code:'CUSTOMER_SOURCE_CHANGED'});
      const source=await read(transaction);assert.match(source.customer_edit_fingerprint,/^[a-f0-9]{64}$/);
      await transaction('customer_profile').where({id:customerId}).update({company_name:'Newer company'});
      const mutation={full_name:'Stale edit',expected_fingerprint:source.customer_edit_fingerprint};
      await assert.rejects(service(transaction).updateCustomer(customerId,mutation,actor),{code:'CUSTOMER_SOURCE_CHANGED'});
      assert.equal((await transaction('customer_profile').where({id:customerId}).first()).company_name,'Newer company');
    });
    await isolated('list and detail confirm the same complete customer snapshot',async transaction=>{
      const detail=await read(transaction);
      const all=await service(transaction).listCustomers({q:'QA unchanged customer',deleted_scope:'all'},actor);
      assert.equal(all.items.find(row=>row.id===customerId)?.customer_edit_fingerprint,detail.customer_edit_fingerprint);
    });
    await isolated('a customer audit failure rolls back the business update',async transaction=>{
      const source=await read(transaction),trigger=`qa_customer_audit_${randomUUID().replaceAll('-','')}`;
      await transaction.raw(`CREATE FUNCTION ${trigger}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.entity_type='customer_profile' AND NEW.entity_id='${customerId}' THEN RAISE EXCEPTION 'qa customer audit failure'; END IF; RETURN NEW; END $$; CREATE TRIGGER ${trigger} BEFORE INSERT ON audit_log FOR EACH ROW EXECUTE FUNCTION ${trigger}()`);
      const mutation={full_name:'Must roll back',expected_fingerprint:source.customer_edit_fingerprint};
      await assert.rejects(service(transaction).updateCustomer(customerId,mutation,actor),/qa customer audit failure/);
      assert.equal((await transaction('customer_profile').where({id:customerId}).first()).full_name,'QA unchanged customer');
    });
    await isolated('revoked create/read grants cannot leave a new profile behind',async transaction=>{
      const before=await transaction('customer_profile').count('* as total').first();
      for(const code of ['customer.create','customer.read']){
        await assert.rejects(transaction.transaction(async attempt=>{
          const permission=permissions.find(row=>row.code===code)!;await attempt('admin_role_permission').where({admin_role_id:role,admin_permission_id:permission.id}).delete();
          await assert.rejects(service(attempt).createCustomer({full_name:'Forbidden create'},actor),{code:'AUTH_FORBIDDEN'});
          assert.deepEqual(await attempt('customer_profile').count('* as total').first(),before);throw new Rollback();
        }),Rollback);
      }
    });
    await isolated('archive and restore recheck their own grants and permanent delete ignores a forged Super Admin role',async transaction=>{
      let source=await read(transaction),permission=permissions.find(row=>row.code==='customer.archive')!;
      await transaction('admin_role_permission').where({admin_role_id:role,admin_permission_id:permission.id}).delete();
      await assert.rejects(service(transaction).archiveCustomer(customerId,actor,{expected_fingerprint:source.customer_edit_fingerprint}),{code:'AUTH_FORBIDDEN'});
      assert.equal((await transaction('customer_profile').where({id:customerId}).first()).deleted_at,null);
      await transaction('admin_role_permission').insert({admin_role_id:role,admin_permission_id:permission.id});
      await transaction('customer_profile').where({id:customerId}).update({deleted_at:transaction.fn.now()});source=await read(transaction);
      permission=permissions.find(row=>row.code==='customer.restore')!;await transaction('admin_role_permission').where({admin_role_id:role,admin_permission_id:permission.id}).delete();
      await assert.rejects(service(transaction).restoreCustomer(customerId,actor,{expected_fingerprint:source.customer_edit_fingerprint}),{code:'AUTH_FORBIDDEN'});
      await assert.rejects(service(transaction).permanentlyDeleteCustomer(customerId,actor,{expected_fingerprint:source.customer_edit_fingerprint}),{code:'AUTH_FORBIDDEN'});
      assert.ok(await transaction('customer_profile').where({id:customerId}).first());
    });
    await isolated('create, update and lifecycle return fresh scoped fingerprints and exactly one atomic audit each',async transaction=>{
      const api=service(transaction),created=await api.createCustomer({full_name:'QA lifecycle profile'},actor),id=created.customer.id;
      assert.match(created.customer_edit_fingerprint,/^[a-f0-9]{64}$/);assert.equal(created.summary.quote_count,null);
      const updated=await api.updateCustomer(id,{full_name:'QA lifecycle changed',expected_fingerprint:created.customer_edit_fingerprint},actor);assert.notEqual(updated.customer_edit_fingerprint,created.customer_edit_fingerprint);
      await assert.rejects(api.updateCustomer(id,{full_name:'Stale duplicate',expected_fingerprint:created.customer_edit_fingerprint},actor),{code:'CUSTOMER_SOURCE_CHANGED'});
      const archived=await api.archiveCustomer(id,actor,{expected_fingerprint:updated.customer_edit_fingerprint});assert.ok(archived.customer.deleted_at);
      const restored=await api.restoreCustomer(id,actor,{expected_fingerprint:archived.customer_edit_fingerprint});assert.equal(restored.customer.deleted_at,null);
      const final=await api.archiveCustomer(id,actor,{expected_fingerprint:restored.customer_edit_fingerprint});
      const superRole=await transaction('admin_role').where({code:'super_admin'}).first('id');assert.ok(superRole);
      await transaction('admin_user_role').where({admin_user_id:actorId}).update({admin_role_id:superRole.id});
      await api.permanentlyDeleteCustomer(id,{...actor,roles:['cached_old_role']},{expected_fingerprint:final.customer_edit_fingerprint});
      assert.equal(await transaction('customer_profile').where({id}).first(),undefined);
      const audits=await transaction('audit_log').where({entity_type:'customer_profile',entity_id:id}).orderBy('created_at');assert.equal(audits.length,6);assert.ok(audits.every(row=>row.actor_id===actorId));
      assert.equal(audits.filter(row=>row.action==='create').length,1);assert.equal(audits.filter(row=>row.action==='soft_delete').length,2);
    });
    throw new Rollback();
  }),Rollback);}finally{await db.destroy();}
});

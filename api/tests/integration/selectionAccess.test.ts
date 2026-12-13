import 'reflect-metadata';
import {strict as assert} from 'node:assert';
import {test} from 'node:test';
import {randomUUID} from 'node:crypto';
import knex from 'knex';
import {createDatabaseConfig} from '../../src/config/database';
import type {KnexService} from '../../src/db/knex.service';
import {SelectionConfigService} from '../../src/modules/product-selection/selectionConfig.service';
const selectionMigration=require('../../migrations/202612020001_selectionPermissions.js') as {up:(db:unknown)=>Promise<void>};

test('selection configuration uses explicit current capabilities rather than a seeded role name',async suite=>{
  assert.match(process.env.DATABASE_NAME??'',/_qa_nia_\d{13}$/);assert.equal(process.env.AI_PROVIDER,'openai');assert.equal(process.env.AI_LIVE_REQUESTS_ENABLED,'true');
  const db=knex(createDatabaseConfig());class Rollback extends Error{}
  try{await assert.rejects(db.transaction(async trx=>{
    const codes=['selection_profile.read','selection_profile.update','selection_profile.review','selection_profile.publish'];
    await trx('admin_permission').insert(codes.map(code=>({id:randomUUID(),code,description:'QA selection capability'}))).onConflict('code').ignore();
    const permissions=await trx('admin_permission').whereIn('code',[...codes,'product_category.read','product_category.update']).select('id','code');
    const roleIds=new Map<string,string>(),actors=new Map<string,string>();
    for(const [name,grants]of Object.entries({author:['product_category.read','product_category.update','selection_profile.read','selection_profile.update'],reviewer:['product_category.read','selection_profile.read','selection_profile.review','selection_profile.publish'],reviewOnly:['product_category.read','selection_profile.read','selection_profile.review'],publishOnly:['product_category.read','selection_profile.read','selection_profile.publish'],legacy:['product_category.read','product_category.update']})){
      const role=randomUUID(),actor=randomUUID();roleIds.set(name,role);actors.set(name,actor);
      await trx('admin_role').insert({id:role,code:`qa_selection_access_${role}`,name:`QA selection ${name}`,status:'active'});
      await trx('admin_role_permission').insert(grants.map(code=>({admin_role_id:role,admin_permission_id:permissions.find(permission=>permission.code===code)!.id})));
      await trx('admin_user').insert({id:actor,email:`${actor}@qa.invalid`,display_name:`QA selection ${name}`,status:'active',password_hash:'not-a-login-hash'});
      await trx('admin_user_role').insert({admin_user_id:actor,admin_role_id:role});
    }
    const category=randomUUID();await trx('product_category').insert({id:category,name:'QA selection access',slug:`qa-selection-access-${category}`,status:'active'});
    async function isolated(name:string,body:(scope:typeof trx,service:SelectionConfigService)=>Promise<void>){await suite.test(name,async()=>assert.rejects(trx.transaction(async scope=>{await body(scope,new SelectionConfigService({db:scope}as unknown as KnexService));throw new Rollback();}),Rollback));}
    const actor=(name:string)=>actors.get(name)!;
    const proposal=async(service:SelectionConfigService)=>{const current=await service.read(category,actor('author'));return service.submit(category,actor('author'),{request_key:randomUUID(),expected_epoch:current.epoch,expected_effective_fingerprint:current.effective_fingerprint,profile:{schema_version:1,mode:'basic',title:'Explicitly reviewed lookup',description:'No technical fit claim.',questions:[]}});};
    await isolated('additive migration preserves prior category read/proposal access without granting review or publication',async(scope,service)=>{
      const before=await scope('admin_user').where({id:actor('legacy')}).first();await selectionMigration.up(scope);await service.read(category,actor('legacy'));
      const grants=await scope('admin_role_permission as rp').join('admin_permission as p','p.id','rp.admin_permission_id').where('rp.admin_role_id',roleIds.get('legacy')).pluck('p.code');
      for(const code of ['product_category.read','product_category.update','selection_profile.read','selection_profile.update'])assert.ok(grants.includes(code));
      assert.equal(grants.includes('selection_profile.review'),false);assert.equal(grants.includes('selection_profile.publish'),false);
      assert.equal((await scope('admin_user').where({id:actor('legacy')}).first()).updated_at.getTime(),before.updated_at.getTime());
    });
    await isolated('category editing alone exposes neither private configuration history nor configuration writes',async(_scope,service)=>{
      await assert.rejects(service.read(category,actor('legacy')),{code:'AUTH_FORBIDDEN'});
      const current=await service.read(category,actor('author'));
      await assert.rejects(service.submit(category,actor('legacy'),{request_key:randomUUID(),expected_epoch:'0',expected_effective_fingerprint:current.effective_fingerprint,profile:current.effective_profile.profile}),{code:'AUTH_FORBIDDEN'});
    });
    await isolated('a custom reviewer can publish without category editing and cannot edit the category profile',async(scope,service)=>{
      const saved=await proposal(service);await service.decide(category,saved.revision.id,actor('reviewer'),{decision:'publish',expected_epoch:'0'});
      assert.equal((await service.publicProfile(category,scope)).revision_id,saved.revision.id);
      assert.equal((await service.decide(category,saved.revision.id,actor('reviewer'),{decision:'publish',expected_epoch:'0'})).replayed,true);
      const current=await service.read(category,actor('reviewer'));
      await assert.rejects(service.submit(category,actor('reviewer'),{request_key:randomUUID(),expected_epoch:current.epoch,expected_effective_fingerprint:current.effective_fingerprint,profile:current.effective_profile.profile}),{code:'AUTH_FORBIDDEN'});
    });
    await isolated('review permits rejection while publication requires both review and publish',async(scope,service)=>{
      const saved=await proposal(service);
      for(const name of ['author','reviewOnly','publishOnly'])await assert.rejects(service.decide(category,saved.revision.id,actor(name),{decision:'publish',expected_epoch:'0'}),{code:'AUTH_FORBIDDEN'});
      await service.decide(category,saved.revision.id,actor('reviewOnly'),{decision:'reject',expected_epoch:'0',reason:'Needs specialist review'});
      assert.equal((await scope('selection_config_revision').where({id:saved.revision.id}).first()).status,'rejected');assert.equal((await service.publicProfile(category,scope)).revision_id,null);
    });
    await isolated('revoking publication blocks a retained confirmation and even a replay, without changing the public pointer',async(scope,service)=>{
      const saved=await proposal(service),permission=permissions.find(permission=>permission.code==='selection_profile.publish')!;
      await scope('admin_role_permission').where({admin_role_id:roleIds.get('reviewer'),admin_permission_id:permission.id}).delete();
      await assert.rejects(service.decide(category,saved.revision.id,actor('reviewer'),{decision:'publish',expected_epoch:'0'}),{code:'AUTH_FORBIDDEN'});
      assert.equal((await scope('selection_config_revision').where({id:saved.revision.id}).first()).status,'pending_review');assert.equal((await service.publicProfile(category,scope)).revision_id,null);
      await scope('admin_role_permission').insert({admin_role_id:roleIds.get('reviewer'),admin_permission_id:permission.id});await service.decide(category,saved.revision.id,actor('reviewer'),{decision:'publish',expected_epoch:'0'});
      await scope('admin_role_permission').where({admin_role_id:roleIds.get('reviewer'),admin_permission_id:permission.id}).delete();await assert.rejects(service.decide(category,saved.revision.id,actor('reviewer'),{decision:'publish',expected_epoch:'0'}),{code:'AUTH_FORBIDDEN'});
    });
    await isolated('revoking the author update capability invalidates publication but still allows an authorized rejection',async(scope,service)=>{
      const saved=await proposal(service);await scope('admin_role_permission').where({admin_role_id:roleIds.get('author'),admin_permission_id:permissions.find(permission=>permission.code==='selection_profile.update')!.id}).delete();
      await assert.rejects(service.decide(category,saved.revision.id,actor('reviewer'),{decision:'publish',expected_epoch:'0'}),{code:'AUTH_FORBIDDEN'});
      await service.decide(category,saved.revision.id,actor('reviewOnly'),{decision:'reject',expected_epoch:'0',reason:'Author no longer authorized'});assert.equal((await service.publicProfile(category,scope)).revision_id,null);
    });
    throw new Rollback();
  }),Rollback);}finally{await db.destroy();}
});

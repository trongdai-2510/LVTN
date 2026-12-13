import 'reflect-metadata';
import {strict as assert} from 'node:assert';
import {test} from 'node:test';
import {randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import knex from 'knex';
import {createDatabaseConfig} from '../../src/config/database';
import type {KnexService} from '../../src/db/knex.service';
import {VariantBulkAttributesService} from '../../src/modules/product-variant/variantBulkAttributes.service';
import {TechnicalSpecRepository} from '../../src/modules/technical-specs/technicalSpec.repository';
import {TechnicalSpecRuleService} from '../../src/modules/technical-specs/technicalSpecRule.service';
import {productChildFingerprint} from '../../src/modules/product-group/productChildRevisionPolicy';

for(const scenario of ['expiry','rules']as const)test(`bulk ${scenario}: a real lock wait cannot invalidate its confirmed execution boundary`,{timeout:30000},async()=>{
  assert.match(process.env.DATABASE_NAME??'',/_qa_nia_\d{13}$/);assert.equal(process.env.AI_PROVIDER,'openai');assert.equal(process.env.AI_LIVE_REQUESTS_ENABLED,'true');
  const db=knex(createDatabaseConfig()),group=randomUUID(),variant=randomUUID(),actor=randomUUID(),ruleId=randomUUID(),barrier=`qa_bulk_barrier_${randomUUID().replaceAll('-','')}`;
  const connection={db}as unknown as KnexService,service=new VariantBulkAttributesService(connection);
  let release!:()=>void,ready!:()=>void,bulkPidReady!:(pid:number)=>void,writerPidReady!:(pid:number)=>void;
  const proceed=new Promise<void>(resolve=>{release=resolve;}),locked=new Promise<void>(resolve=>{ready=resolve;}),bulkPidPromise=new Promise<number>(resolve=>{bulkPidReady=resolve;}),writerPidPromise=new Promise<number>(resolve=>{writerPidReady=resolve;});
  let blocker:Promise<unknown>|undefined,bulk:Promise<unknown>|undefined,writer:Promise<unknown>|undefined,barrierCreated=false;
  try{
    const category=await db('product_category as c').join('product_category as p','p.id','c.parent_id').where({'c.status':'active','p.status':'active'}).whereNull('c.deleted_at').whereNull('p.deleted_at').whereNull('p.parent_id').first('c.id');assert.ok(category);
    const role=await db('admin_role').where({code:'super_admin'}).first('id');assert.ok(role);
    await db('admin_user').insert({id:actor,email:`${actor}@qa.invalid`,display_name:'QA bulk concurrency',password_hash:'not-a-login-hash',status:'active'});await db('admin_user_role').insert({admin_user_id:actor,admin_role_id:role.id});
    await db('product_group').insert({id:group,name:'QA bulk concurrency',slug:`qa-bulk-concurrency-${group}`,category_id:category.id,status:'active',review_status:'draft',publish_status:'unpublished'});
    await db('product_variant').insert({id:variant,product_group_id:group,sku:`PRIVATE-${variant}`,model_code:`Maker-001-${variant}`,variant_name:'QA bulk draft',status:'active',review_status:'draft',publish_status:'unpublished'});
    await db('variant_attribute').insert({product_variant_id:variant,attribute_name:'Công suất',attribute_value:'100 W'});
    if(scenario==='rules')await db('technical_spec_alias_rule').insert({id:ruleId,family_id:ruleId,version:1,alias:'Công suất',canonical_key:'active_power',unit:'W',scope:JSON.stringify({category_id:category.id,source_kind:'variant_attribute'}),status:'approved',is_active:true,created_by:actor,reviewed_by:actor,reviewed_at:db.fn.now()});
    const preview=await service.preview(actor,{variant_ids:[variant],attribute_name:'Công suất',attribute_value:'150 W',add_if_missing:false,request_key:randomUUID()});
    let jobId=preview.id;
    if(scenario==='expiry'){
      const existing=await db('product_variant_attribute_bulk').where({id:preview.id}).first(),input={...existing.input,request_key:randomUUID()};jobId=randomUUID();
      await db('product_variant_attribute_bulk').insert({...existing,id:jobId,request_key:input.request_key,input:JSON.stringify(input),preview:JSON.stringify(existing.preview),results:JSON.stringify({}),input_fingerprint:productChildFingerprint(input),created_at:db.raw("clock_timestamp()-interval '1 hour'"),expires_at:db.raw("clock_timestamp()+interval '750 milliseconds'")});
      blocker=db.transaction(async trx=>{await trx('product_group').where({id:group}).forUpdate().first('id');ready();await proceed;});
    }else{
      await db.raw(`CREATE FUNCTION ${barrier}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.product_variant_id='${variant}' AND NEW.attribute_value='150 W' THEN PERFORM pg_advisory_xact_lock(hashtextextended('${barrier}',0)); END IF; RETURN NEW; END $$; CREATE TRIGGER ${barrier} BEFORE UPDATE ON variant_attribute FOR EACH ROW EXECUTE FUNCTION ${barrier}()`);barrierCreated=true;
      blocker=db.transaction(async trx=>{await trx.raw('select pg_advisory_xact_lock(hashtextextended(?,0))',[barrier]);ready();await proceed;});
    }
    blocker.catch(()=>ready());await locked;
    bulk=db.transaction(async trx=>{bulkPidReady(Number((await trx.raw('select pg_backend_pid() as pid')).rows[0].pid));return new VariantBulkAttributesService({db:trx}as unknown as KnexService).apply(actor,jobId,{variant_ids:[variant]});});bulk.catch(()=>release());
    const bulkPid=await bulkPidPromise;let waiting=false;
    for(let attempt=0;attempt<120;attempt++){if((await db.raw('select pg_blocking_pids(?) as blockers',[bulkPid])).rows[0].blockers.length){waiting=true;break;}await delay(25);}
    assert.equal(waiting,true,'The bulk operation must actually wait at the controlled boundary');
    if(scenario==='expiry'){
      let expired=false;for(let attempt=0;attempt<120;attempt++){expired=(await db.raw('select expires_at<=clock_timestamp() as expired from product_variant_attribute_bulk where id=?',[jobId])).rows[0].expired;if(expired)break;await delay(25);}
      assert.equal(expired,true);release();await blocker;await assert.rejects(bulk,{code:'BULK_PREVIEW_EXPIRED'});
      assert.equal((await db('variant_attribute').where({product_variant_id:variant}).first('attribute_value')).attribute_value,'100 W');
      assert.deepEqual((await db('product_variant_attribute_bulk').where({id:jobId}).first('results')).results,{});
    }else{
      const rule=await db('technical_spec_alias_rule').where({id:ruleId}).first('activation_epoch');let settled=false;
      writer=db.transaction(async trx=>{writerPidReady(Number((await trx.raw('select pg_backend_pid() as pid')).rows[0].pid));const bound={db:trx}as unknown as KnexService;return new TechnicalSpecRuleService(bound,new TechnicalSpecRepository(bound)).setActive(ruleId,actor,false,String(rule.activation_epoch));});writer.finally(()=>{settled=true;}).catch(()=>release());
      const writerPid=await writerPidPromise;let protectedByBulk=false;
      for(let attempt=0;attempt<120;attempt++){if((await db.raw('select pg_blocking_pids(?) as blockers',[writerPid])).rows[0].blockers.includes(bulkPid)){protectedByBulk=true;break;}if(settled)break;await delay(25);}
      release();await Promise.all([blocker,bulk,writer]);
      assert.equal(protectedByBulk,true,'The ordinary rule writer must wait until the already validated bulk write commits');
      assert.equal((await db('technical_spec_alias_rule').where({id:ruleId}).first('is_active')).is_active,false);
    }
  }finally{
    release();await Promise.allSettled([blocker,bulk,writer].filter((value):value is Promise<unknown>=>!!value));
    if(barrierCreated)await db.raw(`DROP TRIGGER IF EXISTS ${barrier} ON variant_attribute; DROP FUNCTION IF EXISTS ${barrier}()`);
    await db.transaction(async trx=>{await trx('product_variant_attribute_bulk').where({actor_id:actor}).delete();await trx('technical_spec_alias_rule').where({id:ruleId}).delete();await trx('variant_attribute').where({product_variant_id:variant}).delete();await trx('product_variant').where({id:variant}).delete();await trx('product_group').where({id:group}).delete();await trx('audit_log').where({actor_id:actor}).delete();await trx('admin_user_role').where({admin_user_id:actor}).delete();await trx('admin_user').where({id:actor}).delete();});await db.destroy();
  }
});

test('a rule writer waiting on the catalog retains its current role grants until commit',{timeout:30000},async()=>{
  assert.match(process.env.DATABASE_NAME??'',/_qa_nia_\d{13}$/);assert.equal(process.env.AI_PROVIDER,'openai');assert.equal(process.env.AI_LIVE_REQUESTS_ENABLED,'true');
  const db=knex(createDatabaseConfig()),actor=randomUUID(),role=randomUUID(),ruleId=randomUUID();
  let release!:()=>void,ready!:()=>void,writerPidReady!:(pid:number)=>void,changerPidReady!:(pid:number)=>void;
  const proceed=new Promise<void>(resolve=>{release=resolve;}),locked=new Promise<void>(resolve=>{ready=resolve;}),writerPidPromise=new Promise<number>(resolve=>{writerPidReady=resolve;}),changerPidPromise=new Promise<number>(resolve=>{changerPidReady=resolve;});
  let blocker:Promise<unknown>|undefined,writer:Promise<unknown>|undefined,changer:Promise<unknown>|undefined;
  try{
    await db('admin_role').insert({id:role,code:`qa_rule_wait_${role}`,name:'QA rule catalog writer',status:'active'});
    const permissions=await db('admin_permission').whereIn('code',['product_group.read','product_variant.read','product_variant.update','spec_alias.review']).select('id','code');assert.equal(permissions.length,4);
    await db('admin_role_permission').insert(permissions.map(row=>({admin_role_id:role,admin_permission_id:row.id})));
    await db('admin_user').insert({id:actor,email:`${actor}@qa.invalid`,display_name:'QA rule grant wait',password_hash:'not-a-login-hash',status:'active'});await db('admin_user_role').insert({admin_user_id:actor,admin_role_id:role});
    const category=await db('product_category').whereNull('deleted_at').first('id');assert.ok(category);
    await db('technical_spec_alias_rule').insert({id:ruleId,family_id:ruleId,version:1,alias:'QA catalog permission source',canonical_key:'active_power',unit:'W',scope:JSON.stringify({category_id:category.id,source_kind:'variant_attribute'}),status:'approved',is_active:true,created_by:actor,reviewed_by:actor,reviewed_at:db.fn.now()});
    blocker=db.transaction(async trx=>{await trx.raw('select pg_advisory_xact_lock(hashtextextended(?,0))',['technical-spec-rule-catalog']);ready();await proceed;});blocker.catch(()=>ready());await locked;
    writer=db.transaction(async trx=>{writerPidReady(Number((await trx.raw('select pg_backend_pid() as pid')).rows[0].pid));const connection={db:trx}as unknown as KnexService;return new TechnicalSpecRuleService(connection,new TechnicalSpecRepository(connection)).setActive(ruleId,actor,false,'0');});writer.catch(()=>release());
    const writerPid=await writerPidPromise;let waiting=false;for(let attempt=0;attempt<120;attempt++){if((await db.raw('select pg_blocking_pids(?) as blockers',[writerPid])).rows[0].blockers.length){waiting=true;break;}await delay(25);}assert.equal(waiting,true);
    let changed=false;changer=db.transaction(async trx=>{changerPidReady(Number((await trx.raw('select pg_backend_pid() as pid')).rows[0].pid));await trx('admin_role').where({id:role}).forUpdate().first('id');await trx('admin_role_permission').where({admin_role_id:role,admin_permission_id:permissions.find(row=>row.code==='spec_alias.review')!.id}).delete();});changer.finally(()=>{changed=true;}).catch(()=>release());
    const changerPid=await changerPidPromise;let protectedByWriter=false;for(let attempt=0;attempt<120;attempt++){if((await db.raw('select pg_blocking_pids(?) as blockers',[changerPid])).rows[0].blockers.includes(writerPid)){protectedByWriter=true;break;}if(changed)break;await delay(25);}
    release();await Promise.all([blocker,writer,changer]);assert.equal(protectedByWriter,true,'Revocation must serialize after the authorized rule write instead of slipping through its catalog wait');
    const connection={db}as unknown as KnexService;await assert.rejects(new TechnicalSpecRuleService(connection,new TechnicalSpecRepository(connection)).setActive(ruleId,actor,true,'1'),{code:'AUTH_FORBIDDEN'});
  }finally{
    release();await Promise.allSettled([blocker,writer,changer].filter((value):value is Promise<unknown>=>!!value));
    await db.transaction(async trx=>{await trx('technical_spec_alias_rule').where({id:ruleId}).delete();await trx('audit_log').where({actor_id:actor}).delete();await trx('admin_user_role').where({admin_user_id:actor}).delete();await trx('admin_user').where({id:actor}).delete();await trx('admin_role_permission').where({admin_role_id:role}).delete();await trx('admin_role').where({id:role}).delete();});await db.destroy();
  }
});

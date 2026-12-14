import 'reflect-metadata';
import {strict as assert} from 'node:assert';
import {test} from 'node:test';
import {randomUUID} from 'node:crypto';
import knex,{type Knex} from 'knex';
import {createDatabaseConfig} from '../../src/config/database';
import type {KnexService} from '../../src/db/knex.service';
import {OperationsWork} from '../../src/modules/operations/operationsWork';

test('dashboard work overview derives current responsibility, blockers and configured deadlines',async suite=>{
  assert.match(process.env.DATABASE_NAME??'',/_qa_nia_\d{13}$/);
  assert.equal(process.env.AI_PROVIDER,'openai');assert.equal(process.env.AI_LIVE_REQUESTS_ENABLED,'true');
  const db=knex(createDatabaseConfig());class Rollback extends Error{}
  try{await assert.rejects(db.transaction(async trx=>{
    const actor=randomUUID(),other=randomUUID(),role=randomUUID(),rule=randomUUID(),ids:string[]=Array.from({length:6},()=>randomUUID());
    await trx('admin_role').insert({id:role,code:`qa_overview_${role}`,name:'QA custom work role',status:'active'});
    const grants=await trx('admin_permission').whereIn('code',['contact.read','contact.update_status','contact.assign']).select('id','code');
    await trx('admin_role_permission').insert(grants.map(p=>({admin_role_id:role,admin_permission_id:p.id})));
    await trx('admin_user').insert([actor,other].map(id=>({id,email:`${id}@qa.invalid`,display_name:'QA overview owner',password_hash:'not-a-login',status:id===actor?'active':'locked'})));
    await trx('admin_user_role').insert([actor,other].map(id=>({admin_user_id:id,admin_role_id:role})));
    const users=await trx('admin_user').whereIn('id',[actor,other]).select('id','logic_user_id'),logic=(id:string)=>users.find(row=>row.id===id)!.logic_user_id;
    function context(scope:Knex.Transaction){const work=new OperationsWork({db:scope}as unknown as KnexService);const read=async()=>{const handler=Reflect.get(work,'overview');assert.equal(typeof handler,'function','The permission-scoped dashboard overview must exist');return Reflect.apply(handler,work,[actor]) as Promise<{counts:Record<string,number>;capabilities:string[];attention:Array<{source_record_id:string;title:string;route:string;due_at:string|null;blocker_reason:string|null}>}>;};return{scope,work,read};}
    const {read}=context(trx);
    const baseline=await read();
    // QA is reused: an older retained fixture may already have the same fixed
    // date. Keep the strict priority assertion while making this source oldest.
    const oldest=(await trx('contact_request').select(trx.raw("coalesce(min(created_at),clock_timestamp())-interval '1 day' as instant")).first()).instant;
    await trx('contact_request').insert(ids.slice(0,5).map((id,index)=>({id,full_name:`QA overview ${index}`,phone:'0901234567',message:'QA',status:index===3?'done':'new',assigned_to:index===0?logic(actor):index===2?logic(other):null,deleted_at:index===4?trx.fn.now():null,created_at:oldest})));
    await trx('quote_request').insert({id:ids[5],full_name:'PRIVATE other source',phone:'0901234567',status:'new',assigned_to:logic(actor)});
    await trx('operations_sla_rule').insert({id:rule,name:'QA overview deadline only',source_module:'contact',config:'{}',enabled:true});
    const version=(await trx('contact_request').where({id:ids[0]}).first('version')).version;
    await trx('operations_deadline').insert({rule_id:rule,source_module:'contact',source_record_id:ids[0],source_version:String(version),rule_version:1,state:'pending',due_at:trx.raw("clock_timestamp()+interval '2 hours'")});
    async function isolated(name:string,body:(value:ReturnType<typeof context>)=>Promise<void>){await suite.test(name,async()=>assert.rejects(trx.transaction(async scope=>{await body(context(scope));throw new Rollback();}),Rollback));}
    await isolated('counts match source work views, count each source once and exclude closed or unauthorized records',async({scope,read,work})=>{
      const duplicateRule=randomUUID();await scope('operations_sla_rule').insert({id:duplicateRule,name:'QA second deadline',source_module:'contact',config:'{}',enabled:true});await scope('operations_deadline').insert({rule_id:duplicateRule,source_module:'contact',source_record_id:ids[0],source_version:String(version),rule_version:1,state:'overdue',due_at:scope.fn.now()});
      const result=await read();assert.deepEqual(result.capabilities,['contact']);
      for(const [view,added]of [['mine',1],['available',1],['blocked',1],['due',1]]as const){assert.equal(result.counts[view],baseline.counts[view]+added);assert.equal(result.counts[view],(await work.list(actor,{view,source:'contact'})).pagination.total);}
      assert.equal(result.counts.open,baseline.counts.open+3);assert.ok(result.attention.length<=3);
      assert.equal(result.attention[0].source_record_id,ids[2]);assert.ok(result.attention[0].blocker_reason);assert.equal(result.attention[0].route,`/contacts/${ids[2]}`);
      assert.ok(!JSON.stringify(result).includes('PRIVATE other source'));assert.ok(result.attention.every(row=>![ids[3],ids[4],ids[5]].includes(row.source_record_id)));
    });
    await isolated('a disabled, outdated or paused deadline never becomes a current due task',async({scope,read})=>{
      for(const patch of [{enabled:false},{enabled:true,version:2}]){await scope('operations_sla_rule').where({id:rule}).update(patch);assert.equal((await read()).counts.due,baseline.counts.due);}
      await scope('operations_sla_rule').where({id:rule}).update({enabled:true,version:1});await scope('operations_deadline').where({rule_id:rule}).update({state:'paused'});assert.equal((await read()).counts.due,baseline.counts.due);
    });
    await isolated('completion and reassignment immediately change the overview without any notification action',async({scope,read})=>{
      await scope('contact_request').where({id:ids[0]}).update({status:'done'});await scope('contact_request').where({id:ids[2]}).update({assigned_to:logic(actor)});
      const result=await read();assert.equal(result.counts.mine,1);assert.equal(result.counts.due,baseline.counts.due);assert.equal(result.counts.blocked,baseline.counts.blocked);
    });
    await isolated('current permission revoke removes source data and does not use stale actor claims',async({scope,read})=>{
      await scope('admin_role_permission').where({admin_role_id:role,admin_permission_id:grants.find(row=>row.code==='contact.read')!.id}).delete();const result=await read();assert.deepEqual(result.capabilities,[]);assert.deepEqual(result.attention,[]);assert.ok(Object.values(result.counts).every(count=>count===0));
    });
    await isolated('unsupported filters are rejected rather than silently changing the scope',async({work})=>{await assert.rejects(work.overview(actor,{owner:other}),{code:'VALIDATION_ERROR'});});
    await isolated('work guidance explains the completion rule and rechecks scope and current state',async({work,scope})=>{
      const guide=await work.guide(actor,'contact',ids[0]);
      assert.equal(guide.done,false);assert.equal(guide.steps.length,3);assert.match(guide.completion,/trạng thái/);
      await scope('contact_request').where({id:ids[0]}).update({status:'done'});
      assert.equal((await work.guide(actor,'contact',ids[0])).done,true);
      await assert.rejects(work.guide(actor,'quote',ids[5]),{code:'AUTH_FORBIDDEN'});
      await assert.rejects(work.guide(actor,'contact',randomUUID()),{code:'NOT_FOUND'});
      await scope('admin_role_permission').where({admin_role_id:role,admin_permission_id:grants.find(row=>row.code==='contact.read')!.id}).delete();
      await assert.rejects(work.guide(actor,'contact',ids[0]),{code:'AUTH_FORBIDDEN'});
    });
    await isolated('an empty upload batch is not counted as work before a file is added',async({scope})=>{
      const codes=await scope('admin_permission').whereIn('code',['file.read','product_group.read','product_variant.read']).pluck('id');await scope('admin_role_permission').insert(codes.map(id=>({admin_role_id:role,admin_permission_id:id}))).onConflict(['admin_role_id','admin_permission_id']).ignore();
      const work=new OperationsWork({db:scope}as unknown as KnexService),empty=randomUUID(),before=await work.overview(actor);await scope('media_intake_batch').insert({id:empty,batch_name:'QA empty upload',created_by:logic(actor)});
      assert.deepEqual((await work.overview(actor)).counts,before.counts);assert.ok(!(await work.list(actor,{source:'media',view:'mine'})).items.some(item=>item.source_record_id===empty));
    });
    throw new Rollback();
  }),Rollback);}finally{await db.destroy();}
});

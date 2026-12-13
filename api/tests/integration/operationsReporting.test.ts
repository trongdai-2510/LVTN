import 'reflect-metadata';
import {strict as assert} from 'node:assert';
import {test} from 'node:test';
import {randomUUID} from 'node:crypto';
import knex,{type Knex} from 'knex';
import {createDatabaseConfig} from '../../src/config/database';
import type {KnexService} from '../../src/db/knex.service';
import {OperationsWork} from '../../src/modules/operations/operationsWork';
import {NiaTools} from '../../src/modules/nia/nia.tools';
import {NiaPolicy} from '../../src/modules/nia/nia.policy';

type Counts=Record<'total'|'work_pending'|'in_progress'|'blocked'|'done'|'overdue'|'due_soon'|'without_deadline',number>;
interface Report{counts:Counts;capabilities:readonly string[];by_source:Array<{source_module:string}&Counts>;by_assignee:Array<{assigned_to:number|null;assignee_name:string|null}&Counts>;assignee_pagination:{page:number;total:number};definitions:Record<string,string>;as_of:string;}

test('operations reporting reuses current Work responsibility and actual deadline versions without exposing source payloads',async suite=>{
  assert.match(process.env.DATABASE_NAME??'',/_qa_nia_\d{13}$/);assert.equal(process.env.AI_PROVIDER,'openai');assert.equal(process.env.AI_LIVE_REQUESTS_ENABLED,'true');const db=knex(createDatabaseConfig());class Rollback extends Error{}
  try{await assert.rejects(db.transaction(async trx=>{
    const actor=randomUUID(),other=randomUUID(),role=randomUUID(),ids=Array.from({length:7},()=>randomUUID()),rule=randomUUID();await trx('admin_role').insert({id:role,code:`qa_ops_report_${role}`,name:'QA actual operations reporting',status:'active'});const grants=await trx('admin_permission').whereIn('code',['contact.read','contact.update_status','contact.assign']).select('id','code');await trx('admin_role_permission').insert(grants.map(p=>({admin_role_id:role,admin_permission_id:p.id})));await trx('admin_user').insert([actor,other].map(id=>({id,email:`${id}@qa.invalid`,display_name:id===actor?'QA operational owner':'QA locked owner',password_hash:'not-a-login',status:id===actor?'active':'locked'})));await trx('admin_user_role').insert([actor,other].map(id=>({admin_user_id:id,admin_role_id:role})));const users=await trx('admin_user').whereIn('id',[actor,other]).select('id','logic_user_id'),logic=(id:string)=>Number(users.find(row=>row.id===id)!.logic_user_id);
    function context(scope:Knex.Transaction){const work=new OperationsWork({db:scope}as unknown as KnexService),report=async(input:Record<string,unknown>={})=>{const method=Reflect.get(work,'report');assert.equal(typeof method,'function','Current operations report must be implemented');return Reflect.apply(method,work,[actor,input])as Promise<Report>;};return{work,report,scope};}
    const baseline=await context(trx).report();
    await trx('contact_request').insert(ids.slice(0,6).map((id,index)=>({id,full_name:`PRIVATE ops report ${id}`,phone:'0901234567',message:'PRIVATE business message',status:index===1?'in_progress':index===4?'done':'new',assigned_to:index===3?null:index===2?logic(other):logic(actor),deleted_at:index===5?trx.fn.now():null})));await trx('quote_request').insert({id:ids[6],full_name:'PRIVATE forbidden quote',phone:'0901234567',status:'new'});
    await trx('operations_sla_rule').insert({id:rule,name:'QA deadline fixture',source_module:'contact',config:'{}',enabled:true});const versions=await trx('contact_request').whereIn('id',ids).select('id','version');for(const index of [1,2,3])await trx('operations_deadline').insert({rule_id:rule,source_module:'contact',source_record_id:ids[index],source_version:String(versions.find(row=>row.id===ids[index])!.version),rule_version:1,state:index===3?'pending':'overdue',due_at:trx.raw(index===3?"clock_timestamp()+interval '2 hours'":"clock_timestamp()-interval '1 hour'")});
    async function isolated(name:string,body:(value:ReturnType<typeof context>)=>Promise<void>){await suite.test(name,async()=>assert.rejects(trx.transaction(async scope=>{await body(context(scope));throw new Rollback();}),Rollback));}
    await isolated('each visible source contributes once; state counts partition the snapshot and deadlines do not count blocked or closed work',async({report,work,scope})=>{
      const duplicate=randomUUID();await scope('operations_sla_rule').insert({id:duplicate,name:'QA second deadline',source_module:'contact',config:'{}',enabled:true});await scope('operations_deadline').insert({rule_id:duplicate,source_module:'contact',source_record_id:ids[1],source_version:String(versions.find(row=>row.id===ids[1])!.version),rule_version:1,state:'overdue',due_at:scope.raw("clock_timestamp()-interval '30 minutes'")});const value=await report();assert.deepEqual(value.capabilities,['contact']);for(const [key,added]of Object.entries({total:5,work_pending:2,in_progress:1,blocked:1,done:1,overdue:1,due_soon:1,without_deadline:1}))assert.equal(value.counts[key as keyof Counts],baseline.counts[key as keyof Counts]+added,key);assert.equal(value.counts.total,value.counts.work_pending+value.counts.in_progress+value.counts.blocked+value.counts.done);assert.equal((await work.list(actor,{view:'all',source:'contact',deleted_scope:'active'}as never)).pagination.total,value.counts.total-value.counts.done);assert.ok(value.definitions.snapshot);assert.ok(!JSON.stringify(value).includes('PRIVATE'));assert.ok(!JSON.stringify(value).includes('0901234567'));assert.ok(ids.every(id=>!JSON.stringify(value).includes(id)));
    });
    await isolated('grouped assignee counts and drill-downs use actual source assignment and do not expose unrelated business data',async({report,work})=>{
      const value=await report({source:'contact'}),owner=value.by_assignee.find(row=>row.assigned_to===logic(actor));assert.ok(owner);assert.equal(owner.total,3);assert.equal(owner.assignee_name,'QA operational owner');let blocked=value.by_assignee.find(row=>row.assigned_to===logic(other));for(let page=2;!blocked&&page<=Math.ceil(value.assignee_pagination.total/20);page++)blocked=(await report({source:'contact',assignee_page:String(page)})).by_assignee.find(row=>row.assigned_to===logic(other));assert.equal(blocked?.blocked,1);assert.equal((await work.list(actor,{view:'all',source:'contact',owner:String(logic(actor)),deleted_scope:'active'}as never)).pagination.total,2);assert.equal((await work.list(actor,{view:'all',source:'contact',state:'in_progress',deleted_scope:'active'}as never)).pagination.total,value.counts.in_progress);
    });
    await isolated('disabled, stale, paused and resolved deadlines are excluded from current overdue and due-soon counts',async({report,scope})=>{
      await scope('operations_sla_rule').where({id:rule}).update({enabled:false});let value=await report();assert.equal(value.counts.overdue,baseline.counts.overdue);assert.equal(value.counts.due_soon,baseline.counts.due_soon);await scope('operations_sla_rule').where({id:rule}).update({enabled:true,version:2});value=await report();assert.equal(value.counts.overdue,baseline.counts.overdue);await scope('operations_sla_rule').where({id:rule}).update({version:1});await scope('operations_deadline').where({rule_id:rule}).update({state:'paused'});assert.equal((await report()).counts.due_soon,baseline.counts.due_soon);
    });
    await isolated('archival filters remain explicit and source completion changes current metrics without marking notifications',async({report,scope})=>{
      const archived=await report({deleted_scope:'deleted'});assert.ok(archived.counts.done>=1);await scope('contact_request').where({id:ids[1]}).update({status:'done'});const value=await report();assert.equal(value.counts.in_progress,baseline.counts.in_progress);assert.equal(value.counts.done,baseline.counts.done+2);assert.equal(value.counts.overdue,baseline.counts.overdue);
    });
    await isolated('revoke removes all aggregates and explicit unavailable source filters return forbidden',async({report,scope})=>{
      await assert.rejects(report({source:'quote'}),{code:'AUTH_FORBIDDEN'});await scope('admin_role_permission').where({admin_role_id:role}).delete();const value=await report();assert.deepEqual(value.capabilities,[]);assert.ok(Object.values(value.counts).every(count=>count===0));assert.deepEqual(value.by_source,[]);assert.deepEqual(value.by_assignee,[]);await assert.rejects(report({source:'contact'}),{code:'AUTH_FORBIDDEN'});
    });
    await isolated('NIA reads actual aggregates with stable evidence, omits assignees and rejects unavailable or revoked capabilities',async({report,work,scope})=>{
      const permission=await scope('admin_permission').where({code:'ai.use'}).first('id');assert.ok(permission);await scope('admin_role_permission').insert({admin_role_id:role,admin_permission_id:permission.id});
      const policy=new NiaPolicy({db:scope}as unknown as KnexService),tools=Reflect.construct(NiaTools,[policy,...Array(16).fill(undefined),work])as NiaTools;
      assert.ok(tools.catalog(await policy.actor(actor)).some(tool=>tool.name==='operations_metrics'));
      const args={source:'contact',deleted_scope:'active'},evidence=await tools.execute('operations_metrics',args,actor),again=await tools.execute('operations_metrics',args,actor),data=evidence.data as Record<string,unknown>;
      assert.deepEqual(data.counts,(await report({source:'contact'})).counts);assert.equal(evidence.fingerprint,again.fingerprint);assert.deepEqual(evidence.required_permissions,['ai.use','contact.read']);
      for(const key of ['by_assignee','assignee_pagination','as_of'])assert.equal(Object.prototype.hasOwnProperty.call(data,key),false);
      const serialized=JSON.stringify(data);for(const secret of ['QA operational owner','QA locked owner','PRIVATE','0901234567',...ids])assert.equal(serialized.includes(secret),false);
      await assert.rejects(tools.execute('operations_metrics',{source:'quote',deleted_scope:'active'},actor),{code:'AUTH_FORBIDDEN'});
      await assert.rejects(tools.execute('operations_metrics',{source:'contact',deleted_scope:['active']},actor),{code:'VALIDATION_ERROR'});
      await scope('admin_role_permission').where({admin_role_id:role}).whereIn('admin_permission_id',scope('admin_permission').where({code:'contact.read'}).select('id')).delete();
      assert.equal(tools.catalog(await policy.actor(actor)).some(tool=>tool.name==='operations_metrics'),false);await assert.rejects(tools.execute('operations_metrics',args,actor),{code:'AUTH_FORBIDDEN'});
    });
    await isolated('closed report and Work filter contracts reject arrays, arbitrary fields and unsupported state without server errors',async({report,work})=>{
      for(const input of [{source:['contact']},{source:'orders'},{assignee_page:'0'},{deleted_scope:'hidden'},{sql:'select secret'}])await assert.rejects(report(input),{code:'VALIDATION_ERROR'});for(const input of [{view:['mine']},{q:['secret']},{state:'sold'},{owner:'9999999999'},{deleted_scope:'hidden'}])await assert.rejects(work.list(actor,input as never),{code:'VALIDATION_ERROR'});
    });
    throw new Rollback();
  }),Rollback);}finally{await db.destroy();}
});

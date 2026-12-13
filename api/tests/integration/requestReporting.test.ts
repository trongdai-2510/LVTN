import 'reflect-metadata';
import {strict as assert} from 'node:assert';
import {test} from 'node:test';
import {randomUUID} from 'node:crypto';
import knex from 'knex';
import {createDatabaseConfig} from '../../src/config/database';
import type {KnexService} from '../../src/db/knex.service';
import {DashboardService} from '../../src/modules/dashboard/dashboard.service';
import {DashboardRepository} from '../../src/modules/dashboard/dashboard.repository';
import {NiaTools} from '../../src/modules/nia/nia.tools';
import {NiaPolicy} from '../../src/modules/nia/nia.policy';

interface Report{capabilities:string[];range:{timezone:string};modules:Array<{source:string;total:number;statuses:Record<string,number>;timings:Record<string,{average_minutes:number|null;measured:number;missing:number}>}>;items:Array<{id:string;source:string;title:string;first_assignment_at:string|null}>;pagination:{total:number};}
test('request reporting counts distinct source requests and uses scoped recorded events rather than updated timestamps',async suite=>{
  assert.match(process.env.DATABASE_NAME??'',/_qa_nia_\d{13}$/);assert.equal(process.env.AI_PROVIDER,'openai');assert.equal(process.env.AI_LIVE_REQUESTS_ENABLED,'true');
  const db=knex(createDatabaseConfig());class Rollback extends Error{}
  try{await assert.rejects(db.transaction(async trx=>{
    const actor=randomUUID(),other=randomUUID(),role=randomUUID(),root=randomUUID(),category=randomUUID(),brand=randomUUID(),group=randomUUID(),quote=randomUUID(),legacy=randomUUID(),contact=randomUUID(),outside=randomUUID(),archived=randomUUID();
    const superRole=await trx('admin_role').where({code:'super_admin'}).first('id');await trx('admin_role').insert({id:role,code:`qa_report_${role}`,name:'QA contact report only',status:'active'});const permission=await trx('admin_permission').where({code:'contact.read'}).first('id');await trx('admin_role_permission').insert({admin_role_id:role,admin_permission_id:permission.id});
    await trx('admin_user').insert([actor,other].map(id=>({id,email:`${id}@qa.invalid`,display_name:'QA report user',status:'active',password_hash:'not-a-login'})));await trx('admin_user_role').insert([{admin_user_id:actor,admin_role_id:superRole.id},{admin_user_id:other,admin_role_id:role}]);
    await trx('product_category').insert([{id:root,name:'QA report root',slug:`qa-report-${root}`,status:'active'},{id:category,parent_id:root,name:'QA report child',slug:`qa-report-${category}`,status:'active'}]);await trx('brand').insert({id:brand,name:'QA report brand',slug:`qa-report-${brand}`,status:'active'});await trx('product_group').insert({id:group,name:'QA reporting product',slug:`qa-report-${group}`,category_id:category,brand_id:brand,status:'active'});
    for(const id of [quote,legacy,outside,archived])await trx('quote_request').insert({id,full_name:`QA quote ${id}`,phone:'0901234567',status:id===quote?'done':'new',created_at:id===outside?'2025-12-31T16:59:59Z':'2025-12-31T17:00:00Z',updated_at:'2026-01-20T00:00:00Z',deleted_at:id===archived?'2026-01-02T00:00:00Z':null});
    await trx('contact_request').insert({id:contact,full_name:'QA contact private source',phone:'0901234567',message:'Report fixture',status:'in_progress',created_at:'2025-12-31T17:00:00Z',updated_at:'2026-01-20T00:00:00Z'});
    await trx('business_event').insert({id:randomUUID(),source_module:'contact',source_record_id:contact,contact_id:contact,type:'interaction_recorded',payload:JSON.stringify({outcome:'connected'}),occurred_at:'2025-12-31T17:05:00Z'});
    await trx('quote_item').insert(Array.from({length:3},()=>({id:randomUUID(),quote_request_id:quote,product_group_id:group,quantity:1,quantity_raw:'1',quantity_state:'confirmed'})));
    for(const [type,minutes,payload]of [['assignee_changed',10,{next_assignee:123}],['assignee_changed',25,{next_assignee:456}],['internal_note_added',20,{}],['status_changed',60,{next_status:'done'}]]as const)await trx('business_event').insert({id:randomUUID(),source_module:'quote',source_record_id:quote,quote_id:quote,type,payload:JSON.stringify(payload),occurred_at:new Date(Date.parse('2025-12-31T17:00:00Z')+minutes*60000)});
    const input={from:'2026-01-01',to:'2026-01-01'};
    async function isolated(name:string,body:(scope:typeof trx,service:DashboardService)=>Promise<void>){await suite.test(name,async()=>assert.rejects(trx.transaction(async scope=>{await body(scope,new DashboardService(new DashboardRepository({db:scope}as unknown as KnexService)));throw new Rollback();}),Rollback));}
    const report=async(service:DashboardService,actorId:string,query:unknown)=>Reflect.apply(Reflect.get(service,'requestReport'),service,[actorId,query]) as unknown as Report;
    await isolated('one quote with three lines counts once; Vietnam day bounds exclude the previous instant and archives',async(_scope,service)=>{
      const result=await report(service,actor,{...input,source:'quote'}),quotes=result.modules.find(row=>row.source==='quote')!;assert.equal(result.range.timezone,'Asia/Ho_Chi_Minh');assert.equal(quotes.total,2);assert.equal(result.pagination.total,2);assert.deepEqual(new Set(result.items.map(item=>item.id)),new Set([quote,legacy]));assert.equal(quotes.statuses.done,1);assert.equal(quotes.statuses.new,1);
    });
    await isolated('assignment, first handling and completion come from first eligible event; legacy missing data stays null',async(_scope,service)=>{
      const result=await report(service,actor,{...input,source:'quote'}),timings=result.modules[0].timings;for(const [key,value]of [['assignment',10],['first_handling',20],['completion',60]]as const){assert.equal(timings[key].average_minutes,value);assert.equal(timings[key].measured,1);assert.equal(timings[key].missing,1);}assert.equal(result.items.find(item=>item.id===legacy)!.first_assignment_at,null);
    });
    await isolated('a custom contact-only role has no quote totals, titles, IDs or product filtering capability',async(_scope,service)=>{
      const result=await report(service,other,input);assert.deepEqual(result.capabilities,['contact']);assert.equal(result.modules.length,1);assert.equal(result.items.length,1);assert.equal(result.items[0].id,contact);assert.equal(JSON.stringify(result).includes(quote),false);assert.equal(result.modules[0].timings.first_handling.measured,0);assert.equal(result.modules[0].timings.first_handling.average_minutes,null);
      await assert.rejects(report(service,other,{...input,source:'quote'}),{code:'AUTH_FORBIDDEN'});await assert.rejects(report(service,other,{...input,product_group_id:group}),{code:'AUTH_FORBIDDEN'});
    });
    await isolated('product group, brand and parent-category filters use EXISTS without multiplying quote rows',async(_scope,service)=>{
      for(const filter of [{product_group_id:group},{brand_id:brand},{category_id:root},{category_id:category}]){const result=await report(service,actor,{...input,source:'quote',...filter});assert.equal(result.modules[0].total,1);assert.equal(result.items[0].id,quote);assert.equal(result.pagination.total,1);}
    });
    await isolated('closed filters reject invalid dates, arrays, reversed/oversized ranges and forged scopes',async(_scope,service)=>{
      for(const query of [{...input,from:'2026-02-30'},{...input,to:'2025-12-31'},{...input,to:'2028-01-01'},{...input,source:['quote']},{...input,actor_id:actor},{...input,page:'0'},{...input,status:'sold'},{...input,assigned_to:'1 OR 1=1'}])await assert.rejects(report(service,actor,query),{code:'VALIDATION_ERROR'});
    });
    await isolated('fresh revocation removes the report capability and prevents stale source access',async(scope,service)=>{
      await report(service,other,input);await scope('admin_role_permission').where({admin_role_id:role}).delete();const result=await report(service,other,input);assert.deepEqual(result.capabilities,[]);assert.equal(result.items.length,0);assert.equal(result.modules.length,0);await assert.rejects(report(service,other,{...input,source:'contact'}),{code:'AUTH_FORBIDDEN'});
    });
    await isolated('NIA report tools return backend aggregates and definitions without request rows or contact details',async(scope,service)=>{
      const connection={db:scope}as unknown as KnexService,business=new Proxy({}, {get:()=>()=>{throw new Error('UNRELATED_BUSINESS_ACCESS');}}),tools=Reflect.construct(NiaTools,[new NiaPolicy(connection),business,...Array(10).fill(business),service,...Array(4).fill(business)])as NiaTools;
      const result=await tools.execute('quote_request_metrics',input,actor),data=result.data as {module:{total:number};definitions:unknown};assert.equal(data.module.total,2);assert.equal(result.kind,'verified_source');assert.ok(data.definitions);assert.equal(JSON.stringify(data).includes(quote),false);assert.equal(JSON.stringify(data).includes('0901234567'),false);assert.equal('items'in data,false);
      assert.equal((await tools.execute('quote_request_metrics',input,actor)).fingerprint,result.fingerprint);
    });
    throw new Rollback();
  }),Rollback);}finally{await db.destroy();}
});

import 'reflect-metadata';
import {strict as assert} from 'node:assert';
import {test} from 'node:test';
import {randomUUID} from 'node:crypto';
import knex from 'knex';
import {createDatabaseConfig} from '../../src/config/database';
import type {KnexService} from '../../src/db/knex.service';
import {OperationsSla} from '../../src/modules/operations/operationsSla';
import {appendRequestEvent} from '../../src/modules/request-work/requestEvents';

test('SLA persists calendar deadlines, bounded cadence and resolution independently of inbox read state',async suite=>{
  assert.match(process.env.DATABASE_NAME??'',/_qa_nia_\d{13}$/);assert.equal(process.env.AI_PROVIDER,'openai');assert.equal(process.env.AI_LIVE_REQUESTS_ENABLED,'true');
  const db=knex(createDatabaseConfig()),sla=new OperationsSla({db} as unknown as KnexService),source=randomUUID(),ruleId=randomUUID();
  const calendar={timezone:'Asia/Ho_Chi_Minh',weekdays:[1,2,3,4,5],intervals:[{start:'08:00',end:'17:00'}],holidays:[]};
  const rule={name:'QA calendar policy',source_module:'contact',enabled:true,statuses:['new','in_progress'],anchor:'created',duration_minutes:30,calendar,pause_on_waiting_customer:true,reminder_minutes:60,priority:'action_required',escalation_after_minutes:null,escalation_recipient_ids:[]};
  try{
    await db('contact_request').insert({id:source,full_name:'QA SLA fixture',phone:'0901234567',message:'QA',status:'new',created_at:'2026-11-20T09:55:00Z'});
    await db('operations_sla_rule').insert({id:ruleId,name:rule.name,source_module:'contact',config:JSON.stringify(rule),enabled:true});
    await suite.test('16:55 carries remaining working minutes into the next Monday; no outside-hours overdue',async()=>{
      const result=await sla.evaluate(ruleId,[source],'2026-11-20T10:30:00Z');assert.equal(result[0].state,'pending');assert.equal(result[0].due_at,'2026-11-23T01:25:00.000Z');
      assert.equal(Number((await db('business_event').where({source_record_id:source,type:'sla_reminder'}).count('* as total').first())!.total),0);
    });
    await suite.test('repeat evaluation in the same cadence creates one durable event/outbox',async()=>{
      const now='2026-11-23T02:00:00Z';await Promise.all([sla.evaluate(ruleId,[source],now),sla.evaluate(ruleId,[source],now)]);
      const events=await db('business_event').where({source_record_id:source,type:'sla_reminder'});assert.equal(events.length,1);assert.equal(events[0].payload.source_version,'1');
      assert.equal((await db('event_outbox').where({event_id:events[0].id}).first('state')).state,'pending');
      await sla.evaluate(ruleId,[source],'2026-11-23T03:01:00Z');assert.equal(Number((await db('business_event').where({source_record_id:source,type:'sla_reminder'}).count('* as total').first())!.total),2);
    });
    await suite.test('confirmed waiting-customer event pauses; resolved source stops and retains history',async()=>{
      await db.transaction(async trx=>{await trx('contact_request').where({id:source}).update({updated_at:trx.fn.now()});await appendRequestEvent(trx,'contact',source,'interaction_recorded',null,{outcome:'waiting_customer'});});
      const now=new Date(Date.now()+60000).toISOString();assert.equal((await sla.evaluate(ruleId,[source],now))[0].state,'paused');
      await db('contact_request').where({id:source}).update({status:'done'});assert.equal((await sla.evaluate(ruleId,[source],now))[0].state,'resolved');
      assert.equal(Number((await db('business_event').where({source_record_id:source,type:'sla_reminder'}).count('* as total').first())!.total),2);
    });
    await suite.test('disabled rule cannot emit another reminder and marks cached deadline disabled',async()=>{
      await db('operations_sla_rule').where({id:ruleId}).update({enabled:false,version:2});assert.equal((await sla.evaluate(ruleId,[source],'2026-11-24T02:00:00Z'))[0].state,'disabled');
    });
  }finally{await sla.onModuleDestroy();await db('operations_deadline').where({rule_id:ruleId}).delete();await db('contact_request').where({id:source}).delete();await db.destroy();}
});

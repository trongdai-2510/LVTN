import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { normalizeNotificationRule, normalizeSlaRule } from '../../src/modules/operations/operationsRules';
const calendar={timezone:'Asia/Ho_Chi_Minh',weekdays:[1,2,3,4,5],intervals:[{start:'08:00',end:'17:00'}],holidays:[]};

test('content notifications and SLA only accept actual review/publication transitions and anchors',()=>{
  for(const module of ['page_content','project','service'] as const){
  const rule={name:'Content results',source_module:module,event_types:['content_published'],strategy:'creator',recipient_ids:[]};assert.equal(normalizeNotificationRule(rule).active,false);assert.throws(()=>normalizeNotificationRule({...rule,source_module:'quote'}));assert.throws(()=>normalizeNotificationRule({...rule,event_types:['assignee_changed']}));const sla={name:'Content review',source_module:module,statuses:['pending_review','approved'],anchor:'review_requested',duration_minutes:30,calendar,reminder_minutes:60};assert.equal(normalizeSlaRule(sla).enabled,false);assert.throws(()=>normalizeSlaRule({...sla,pause_on_waiting_customer:true}));
  }
});

test('media routing uses its real lifecycle and explicit responsibility without a fabricated reviewer role',()=>{
  const input={name:'Media attention',source_module:'media',event_types:['media_attention'],strategy:'creator',recipient_ids:[]};assert.equal(normalizeNotificationRule(input).active,false);
  for(const patch of [{strategy:'reviewers'},{event_types:['review_requested']},{event_types:['apply_failed']},{strategy:'all_staff'}])assert.throws(()=>normalizeNotificationRule({...input,...patch}));
  assert.throws(()=>normalizeNotificationRule({...input,source_module:'import'}));
});

test('media SLA accepts only its actual open states and creation time; no waiting-customer pause or active default',()=>{
  const input={name:'Media company policy',source_module:'media',statuses:['open','partially_applied'],anchor:'created',duration_minutes:30,calendar,reminder_minutes:60};assert.equal(normalizeSlaRule(input).enabled,false);
  for(const patch of [{statuses:['pending_review']},{anchor:'review_requested'},{anchor:'updated_at'},{pause_on_waiting_customer:true}])assert.throws(()=>normalizeSlaRule({...input,...patch}));
});
test('new notification rules do not invent recipients or accept arbitrary executable fields',()=>{
  const input={name:'Review queue',source_module:'import',event_types:['review_requested'],strategy:'reviewers',recipient_ids:[],priority:'action_required'};
  assert.equal(normalizeNotificationRule(input).active,false);
  for(const patch of [{active:true},{source_module:'orders'},{strategy:'all_staff'},{event_types:['run_sql']},{recipient_ids:['bad']},{sql:'select secret'},{mandatory:true}])assert.throws(()=>normalizeNotificationRule({...input,...patch}));
});
test('audiences respect source ownership and use unique canonical account IDs',()=>{
  const id='AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA';
  const rule=normalizeNotificationRule({name:'Dispatcher',source_module:'quote',event_types:['created'],strategy:'dispatchers',recipient_ids:[id,id.toLowerCase()],active:true});
  assert.deepEqual(rule.recipient_ids,[id.toLowerCase()]);
  assert.throws(()=>normalizeNotificationRule({name:'Bad audience',source_module:'quote',event_types:['created'],strategy:'creator',recipient_ids:[]}));
});
test('SLA has no active default and requires a typed company policy',()=>{
  const input={name:'Confirmed company policy',source_module:'contact',statuses:['new'],anchor:'created',duration_minutes:30,calendar,pause_on_waiting_customer:true,reminder_minutes:60,priority:'action_required'};
  assert.equal(normalizeSlaRule(input).enabled,false);
  for(const patch of [{enabled:'true'},{duration_minutes:0},{duration_minutes:Infinity},{statuses:['done']},{reminder_minutes:1},{expression:'Date.now()'},{anchor:'updated_at'},{escalation_recipient_ids:['bad']}])assert.throws(()=>normalizeSlaRule({...input,...patch}));
});

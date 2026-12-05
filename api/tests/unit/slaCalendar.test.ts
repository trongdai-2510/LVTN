import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { addWorkingMinutes, normalizeCalendar, evaluateRequestDeadline } from '../../src/modules/operations/slaCalendar';

const calendar = { timezone:'Asia/Ho_Chi_Minh', weekdays:[1,2,3,4,5], intervals:[{start:'08:00',end:'12:00'},{start:'13:00',end:'17:00'}], holidays:[] };
test('a 16:55 Friday request receives the remaining 25 working minutes on Monday',()=>{
  assert.equal(addWorkingMinutes('2026-11-20T09:55:00Z',30,normalizeCalendar(calendar)), '2026-11-23T01:25:00.000Z');
});
test('working time respects lunch, holidays, weekend and explicit zero elapsed work',()=>{
  const configured=normalizeCalendar({...calendar,holidays:['2026-11-23']});
  assert.equal(addWorkingMinutes('2026-11-20T09:55:00Z',30,configured),'2026-11-24T01:25:00.000Z');
  assert.equal(addWorkingMinutes('2026-11-23T04:55:00Z',30,normalizeCalendar(calendar)),'2026-11-23T06:25:00.000Z');
  assert.equal(addWorkingMinutes('2026-11-22T03:00:00Z',30,normalizeCalendar(calendar)),'2026-11-23T01:30:00.000Z');
  assert.equal(addWorkingMinutes('2026-11-23T01:00:00Z',0,configured),'2026-11-23T01:00:00.000Z');
});
test('closed confirmed pause intervals do not consume working time',()=>{
  assert.equal(addWorkingMinutes('2026-11-23T01:00:00Z',60,normalizeCalendar(calendar),[{start:'2026-11-23T01:10:00Z',end:'2026-11-23T01:40:00Z'}]),'2026-11-23T02:30:00.000Z');
});
test('invalid, overlapping or free-form calendars are rejected before evaluation',()=>{
  for(const change of [{timezone:'UTC'},{weekdays:[]},{weekdays:[1,1]},{holidays:['2026-02-30']},{intervals:[{start:'17:00',end:'08:00'}]},{intervals:[{start:'08:00',end:'12:00'},{start:'11:00',end:'13:00'}]},{expression:'process.exit()'}]) assert.throws(()=>normalizeCalendar({...calendar,...change}));
  assert.throws(()=>addWorkingMinutes('bad',30,normalizeCalendar(calendar)));
  assert.throws(()=>addWorkingMinutes('2026-11-23T01:00:00Z',-1,normalizeCalendar(calendar)));
});
test('disabled rules and missing event anchors never create invented deadlines',()=>{
  const rule={enabled:false,anchor:'assigned' as const,duration_minutes:30,calendar:normalizeCalendar(calendar),pause_on_waiting_customer:true};
  const source={status:'new',created_at:'2026-11-20T09:55:00Z',deleted_at:null};
  assert.equal(evaluateRequestDeadline(rule,source,[],'2026-11-20T10:30:00Z').state,'disabled');
  assert.equal(evaluateRequestDeadline({...rule,enabled:true},source,[],'2026-11-20T10:30:00Z').state,'insufficient_data');
});
test('read state does not resolve SLA; business terminal states and archive do',()=>{
  const rule={enabled:true,anchor:'created' as const,duration_minutes:30,calendar:normalizeCalendar(calendar),pause_on_waiting_customer:true};
  const source={status:'new',created_at:'2026-11-20T09:55:00Z',deleted_at:null};
  assert.equal(evaluateRequestDeadline(rule,source,[],'2026-11-20T10:25:00Z').state,'pending');
  assert.equal(evaluateRequestDeadline(rule,source,[],'2026-11-23T01:26:00Z').state,'overdue');
  for(const status of ['done','spam','invalid'])assert.equal(evaluateRequestDeadline(rule,{...source,status},[],'2026-11-23T01:26:00Z').state,'resolved');
  assert.equal(evaluateRequestDeadline(rule,{...source,deleted_at:'2026-11-20T10:00:00Z'},[],'2026-11-23T01:26:00Z').state,'resolved');
});
test('only rule-enabled, recorded waiting-customer outcomes pause the deadline',()=>{
  const rule={enabled:true,anchor:'created' as const,duration_minutes:30,calendar:normalizeCalendar(calendar),pause_on_waiting_customer:true};
  const source={status:'new',created_at:'2026-11-23T01:00:00Z',deleted_at:null};
  const events=[{type:'interaction_recorded',occurred_at:'2026-11-23T01:10:00Z',outcome:'waiting_customer'}];
  assert.equal(evaluateRequestDeadline(rule,source,events,'2026-11-23T04:00:00Z').state,'paused');
  assert.equal(evaluateRequestDeadline({...rule,pause_on_waiting_customer:false},source,events,'2026-11-23T04:00:00Z').state,'overdue');
});

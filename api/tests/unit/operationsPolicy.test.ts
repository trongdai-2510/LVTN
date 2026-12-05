import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { canDeliverNotification, canViewNotification, workState } from '../../src/modules/operations/operationsPolicy';

const actor={id:'employee',logic_user_id:12,active:true,permissions:['quote.read','quote.update_status'],can_review_products:false};
const source={module:'quote' as const,id:'q',exists:true,status:'new',deleted_at:null,assigned_to:12,version:3,creator_id:null};
const rule={active:true,strategy:'assignee' as const,recipient_ids:[]};
const event={type:'assignee_changed',actor_id:'manager',payload:{next_assignee:12}};

test('content reviewers follow the current real approval authority and current module update grant',()=>{
  for(const module of ['page_content','project','service'] as const){
  const content={...source,module,status:'pending_review',assigned_to:null,creator_id:'author'},reviewer={...actor,permissions:[`${module}.read`,`${module}.update`],can_review_content:true},audience={active:true,strategy:'reviewers'as const,recipient_ids:[actor.id]};assert.equal(canViewNotification(reviewer,content,audience),true);assert.equal(canViewNotification({...reviewer,can_review_content:false},content,audience),false);assert.equal(canViewNotification({...reviewer,permissions:[`${module}.read`]},content,audience),false);assert.equal(workState({...content,module:'media',status:'partially_applied'}),'in_progress');
  }
});

test('content publication supersedes an approval delivery while historical facts remain independent',()=>{
  for(const module of ['page_content','project','service'] as const){
  const content={...source,module,status:'published',assigned_to:null,creator_id:actor.id},owner={...actor,permissions:[`${module}.read`]},audience={active:true,strategy:'creator'as const,recipient_ids:[]},approval={type:'review_decided',actor_id:'reviewer',payload:{next_status:'approved'}};assert.equal(canDeliverNotification(owner,content,approval,audience),false);assert.equal(canDeliverNotification(owner,{...content,status:'approved'},approval,audience),true);assert.equal(canDeliverNotification(owner,{...content,status:'pending_review'},approval,audience),false);const publication={type:'content_published',actor_id:'reviewer',payload:{}};assert.equal(canDeliverNotification(owner,content,publication,audience),true);assert.equal(canDeliverNotification(owner,{...content,status:'pending_review'},publication,audience),false);
  }
});

test('media attention requires the current creator, every file/product read permission and the current unresolved event',()=>{
  const owner={...actor,permissions:['product_group.read','product_variant.read','file.read']},batch={...source,module:'media' as const,assigned_to:null,creator_id:actor.id,status:'open',blocker_reason:'Unidentified file',latest_attention_event_id:'media-current'},creator={active:true,strategy:'creator' as const,recipient_ids:[]},attention={id:'media-current',type:'media_attention',actor_id:actor.id,payload:{}};
  assert.equal(canDeliverNotification(owner,batch,attention,creator),true);
  for(const missing of owner.permissions)assert.equal(canDeliverNotification({...owner,permissions:owner.permissions.filter(code=>code!==missing)},batch,attention,creator),false);
  for(const changed of [{...batch,blocker_reason:null},{...batch,status:'applied'},{...batch,status:'archived'},{...batch,latest_attention_event_id:'later'}])assert.equal(canDeliverNotification(owner,changed,attention,creator),false);
  assert.equal(canDeliverNotification(owner,{...batch,requires_import_read:true},attention,creator),false);assert.equal(canDeliverNotification({...owner,permissions:[...owner.permissions,'import.read']},{...batch,requires_import_read:true},attention,creator),true);
  assert.equal(canDeliverNotification(owner,batch,{...attention,type:'media_completed'},creator),false);
});
test('an unresolved import failure can notify its own creator once; resolved or superseded failures cannot',()=>{
  const owner={...actor,permissions:['import.read']},batch={...source,module:'import' as const,status:'ready_to_apply',assigned_to:null,creator_id:actor.id,blocker_reason:'Apply failed',latest_failure_event_id:'failure-a'},creator={active:true,strategy:'creator' as const,recipient_ids:[]},failed={id:'failure-a',type:'apply_failed',actor_id:actor.id,payload:{}};
  assert.equal(canDeliverNotification(owner,batch,failed,creator),true);assert.equal(canDeliverNotification(owner,{...batch,latest_failure_event_id:null},failed,creator),false);assert.equal(canDeliverNotification(owner,batch,{...failed,id:'failure-old'},creator),false);assert.equal(canDeliverNotification(owner,{...batch,status:'applied'},failed,creator),false);assert.equal(canDeliverNotification({...owner,permissions:[]},batch,failed,creator),false);
});
test('delayed review and conflict notifications stop when the current source has already resolved them',()=>{
  const reviewer={...actor,permissions:['import.read']},batch={...source,module:'import' as const,assigned_to:null,creator_id:actor.id,status:'in_review',blocker_reason:null as string|null},creator={active:true,strategy:'creator' as const,recipient_ids:[]},requested={type:'review_requested',actor_id:'other',payload:{}};
  assert.equal(canDeliverNotification(reviewer,batch,requested,creator),true);assert.equal(canDeliverNotification(reviewer,{...batch,status:'applied'},requested,creator),false);const conflict={...requested,type:'conflict_detected'};assert.equal(canDeliverNotification(reviewer,{...batch,blocker_reason:'Open conflict'},conflict,creator),true);assert.equal(canDeliverNotification(reviewer,batch,conflict,creator),false);
});
test('delivery needs active rule, current permissions and a real responsibility; role names are irrelevant',()=>{
  assert.equal(canDeliverNotification(actor,source,event,rule),true);
  assert.equal(canDeliverNotification({...actor,permissions:['quote.read']},source,event,rule),false);
  assert.equal(canDeliverNotification({...actor,active:false},source,event,rule),false);
  assert.equal(canDeliverNotification({...actor,logic_user_id:13},source,event,rule),false);
  assert.equal(canDeliverNotification(actor,source,event,{...rule,active:false}),false);
});
test('ordinary self-actions and outdated assignment events do not create personal noise',()=>{
  assert.equal(canDeliverNotification(actor,source,{...event,actor_id:actor.id},rule),false);
  assert.equal(canDeliverNotification(actor,{...source,assigned_to:13},event,rule),false);
});
test('read/archive notification state never becomes a business workflow state',()=>{
  assert.equal(workState(source),'work_pending');
  assert.equal(workState({...source,status:'in_progress'}),'in_progress');
  for(const status of ['done','spam','invalid'])assert.equal(workState({...source,status}),'done');
  assert.equal(workState({...source,deleted_at:'2026-11-22T00:00:00Z'}),'done');
  assert.equal(workState({...source,assignee_eligible:false}),'blocked');
});
test('SLA events stop at current source closure/version; a read state is not a stop condition',()=>{
  const reminder={type:'sla_reminder',actor_id:null,payload:{source_version:3}};
  assert.equal(canDeliverNotification(actor,source,reminder,rule),true);
  assert.equal(canDeliverNotification(actor,{...source,status:'done'},reminder,rule),false);
  assert.equal(canDeliverNotification(actor,{...source,version:4},reminder,rule),false);
});
test('archived sources remain readable as resolved history while missing/revoked/reassigned sources do not leak',()=>{
  assert.equal(canViewNotification(actor,{...source,deleted_at:'2026-11-22T00:00:00Z'},rule),true);
  assert.equal(canViewNotification(actor,{...source,exists:false},rule),false);
  assert.equal(canViewNotification({...actor,permissions:[]},source,rule),false);
  assert.equal(canViewNotification(actor,{...source,assigned_to:13},rule),false);
});
test('a new role with import.read/review qualifies only for configured review responsibility',()=>{
  const reviewer={...actor,permissions:['import.read','import.review']};
  const batch={...source,module:'import' as const,assigned_to:null,status:'in_review'};
  const configured={active:true,strategy:'reviewers' as const,recipient_ids:[reviewer.id]};
  assert.equal(canDeliverNotification(reviewer,batch,{type:'review_requested',actor_id:'uploader',payload:{}},configured),true);
  assert.equal(canDeliverNotification({...reviewer,permissions:['import.review']},batch,{type:'review_requested',actor_id:'uploader',payload:{}},configured),false);
  assert.equal(canDeliverNotification(reviewer,batch,{type:'review_requested',actor_id:'uploader',payload:{}},{...configured,recipient_ids:[]}),false);
});

test('variant revisions require the current variant read grant for authors and configured reviewers',()=>{
  const revision={...source,module:'product_revision' as const,creator_id:actor.id,requires_variant_read:true};
  const author={...actor,permissions:['product_group.read']};
  const creator={...rule,strategy:'creator' as const};
  assert.equal(canViewNotification(author,revision,creator),false);
  assert.equal(canDeliverNotification(author,revision,{...event,type:'review_decided'},creator),false);
  assert.equal(canViewNotification({...author,permissions:[...author.permissions,'product_variant.read']},revision,creator),true);
  assert.equal(canViewNotification(author,{...revision,requires_variant_read:false},creator),true);
  const reviewers={...rule,strategy:'reviewers' as const,recipient_ids:[author.id]};
  assert.equal(canViewNotification({...author,can_review_products:true},revision,reviewers),false);
});

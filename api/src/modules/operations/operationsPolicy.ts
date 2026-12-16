import {accountSecurityEventTypes,isMandatoryAccountRule} from './accountSecurityPolicy';
export type WorkSource = 'contact'|'quote'|'import'|'product_revision'|'media'|'page_content'|'project'|'service';
export type NotificationSource=WorkSource|'account';
export const terminalWorkStatuses=['done','spam','invalid','applied','cancelled','published','rejected','archived'];
export const inProgressWorkStatuses=['in_progress','in_review','partially_applied'];
export function sourceReadPermissions(source:NotificationSource):string[]{return source==='account'?['admin_user.read']:source==='media'?['product_group.read','product_variant.read','file.read']:source==='product_revision'?['product_group.read']:[`${source}.read`];}
export interface OperationsActor { manages_requests?:boolean; id:string;logic_user_id:number|null;active:boolean;permissions:readonly string[];can_review_products:boolean;can_review_content?:boolean }
export interface OperationsSource { module:NotificationSource;id:string;exists:boolean;status:string;deleted_at:string|null;assigned_to:number|null;version:number|string;creator_id:string|null;assignee_eligible?:boolean;blocker_reason?:string|null;latest_failure_event_id?:string|null;latest_attention_event_id?:string|null;requires_variant_read?:boolean;requires_import_read?:boolean }
export interface AudienceRule {code?:string;active:boolean;strategy:'assignee'|'creator'|'reviewers'|'dispatchers'|'subject';recipient_ids:readonly string[]}
export interface SourceEvent {id?:string;type:string;actor_id:string|null;payload:Record<string,unknown>}
export function workState(source:OperationsSource):'done'|'blocked'|'in_progress'|'work_pending'|'not_applicable' {
  if(source.module==='account')return'not_applicable';
  if(source.deleted_at||terminalWorkStatuses.includes(source.status))return'done';
  if(source.blocker_reason||source.assigned_to!==null&&source.assignee_eligible===false)return'blocked';
  return inProgressWorkStatuses.includes(source.status)?'in_progress':'work_pending';
}
function sourcePermissions(actor:OperationsActor,source:OperationsSource,strategy:AudienceRule['strategy']) {
  const required=[...sourceReadPermissions(source.module)];
  if(source.module==='contact'||source.module==='quote')required.push(...(strategy==='assignee'?[`${source.module}.update_status`]:strategy==='dispatchers'?[`${source.module}.assign`]:[]));
  if(source.module==='import')required.push(...(strategy==='reviewers'?['import.review']:strategy==='dispatchers'?['import.apply']:[]));
  if(['page_content','project','service'].includes(source.module)&&strategy==='reviewers'&&(!actor.can_review_content||!actor.permissions.includes(`${source.module}.update`)))return false;
  if(source.requires_variant_read)required.push('product_variant.read');
  if(source.requires_import_read)required.push('import.read');
  return required.every(permission=>actor.permissions.includes(permission))&&(source.module!=='product_revision'||strategy!=='reviewers'||actor.can_review_products);
}
export function canViewNotification(actor:OperationsActor,source:OperationsSource,rule:AudienceRule):boolean {
  if(source.module==='account')return actor.active&&source.exists&&!source.deleted_at&&actor.id===source.id&&rule.strategy==='subject';
  if(!actor.active||!source.exists||!sourcePermissions(actor,source,rule.strategy))return false;
  if ((source.module==='contact'||source.module==='quote') && actor.manages_requests===false && source.assigned_to!==actor.logic_user_id) return false;
  if(rule.strategy==='assignee')return actor.logic_user_id!==null&&actor.logic_user_id===source.assigned_to;
  if(rule.strategy==='creator')return source.creator_id===actor.id;
  return rule.recipient_ids.includes(actor.id);
}
export function canDeliverNotification(actor:OperationsActor,source:OperationsSource,event:SourceEvent,rule:AudienceRule):boolean {
  if(source.module==='account')return isMandatoryAccountRule(rule)&&accountSecurityEventTypes.includes(event.type as typeof accountSecurityEventTypes[number])&&canViewNotification(actor,source,rule);
  if(!rule.active||source.deleted_at||event.actor_id===actor.id&&!['apply_failed','media_attention'].includes(event.type)||!canViewNotification(actor,source,rule))return false;
  if(event.type==='apply_failed'&&(source.module!=='import'||!event.id||source.latest_failure_event_id!==event.id||workState(source)==='done'))return false;
  if(event.type==='media_attention'&&(source.module!=='media'||!event.id||source.latest_attention_event_id!==event.id||!source.blocker_reason||workState(source)==='done'))return false;
  if(['page_content','project','service'].includes(source.module)){
    if(event.type==='review_decided'&&event.payload.next_status!==source.status)return false;
    if(event.type==='content_published'&&source.status!=='published')return false;
    if(event.type==='content_unpublished'&&source.status==='published')return false;
  }
  if(event.type==='assignee_changed'&&event.payload.next_assignee!==source.assigned_to)return false;
  if(event.type==='review_requested'&&workState(source)==='done')return false;
  if(event.type==='conflict_detected'&&source.module==='import'&&(!source.blocker_reason||workState(source)==='done'))return false;
  if(['sla_reminder','sla_escalated'].includes(event.type)&&(workState(source)==='done'||workState(source)==='blocked'||String(event.payload.source_version)!==String(source.version)))return false;
  return true;
}

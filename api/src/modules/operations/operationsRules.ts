import { AppError } from '../../common/errors/app-error';
import { normalizeCalendar } from './slaCalendar';
import type { WorkSource } from './operationsPolicy';
import {accountSecurityEventTypes} from './accountSecurityPolicy';

export const workSources=['contact','quote','import','product_revision','media','page_content','project','service'] as const;
export const notificationSources=[...workSources,'account']as const;
export const eventTypes=['created','assignee_changed','status_changed','internal_note_added','interaction_recorded','quote_response','commission_paid','commission_approved','proof_returned','followup_updated','followup_review','followup_callback','followup_due','archived','restored','review_requested','review_decided','applied','apply_failed','conflict_detected','sla_reminder','sla_escalated','assignee_ineligible','media_progress','media_completed','media_attention','content_published','content_unpublished',...accountSecurityEventTypes] as const;
const priorities=['info','action_required','critical'];
function bad(message:string):never{throw new AppError({code:'OPERATIONS_CONFIG_INVALID',message,statusCode:400});}
function object(value:unknown,allowed:string[]):Record<string,unknown>{if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).some(key=>!allowed.includes(key)))return bad('Cấu hình chứa trường không được hỗ trợ.');return value as Record<string,unknown>;}
function source(value:unknown):WorkSource{if(!workSources.includes(value as WorkSource))return bad('Phân hệ chưa được hỗ trợ.');return value as WorkSource;}
function name(value:unknown):string{if(typeof value!=='string'||!value.trim()||value.length>200||/[\u0000-\u001f]/.test(value))return bad('Tên quy tắc không hợp lệ.');return value.trim();}
function bool(value:unknown,fallback=false):boolean{if(value===undefined)return fallback;if(typeof value!=='boolean')return bad('Trạng thái quy tắc phải là boolean.');return value;}
function integer(value:unknown,min:number,max:number):number{if(!Number.isInteger(value)||Number(value)<min||Number(value)>max)return bad('Thời lượng hoặc chu kỳ nhắc không hợp lệ.');return Number(value);}
function priority(value:unknown){const result=value??'info';if(!priorities.includes(String(result)))return bad('Mức ưu tiên không hợp lệ.');return result as 'info'|'action_required'|'critical';}
function accountIds(value:unknown):string[]{if(value===undefined)return[];if(!Array.isArray(value)||value.length>50||value.some(id=>typeof id!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)))return bad('Danh sách người nhận phải chứa tối đa 50 account ID hợp lệ.');return[...new Set(value.map(id=>String(id).toLowerCase()))].sort();}
export function normalizeNotificationRule(value:unknown){
  const row=object(value,['name','source_module','event_types','strategy','recipient_ids','priority','active']);
  const module=source(row.source_module),active=bool(row.active),recipients=accountIds(row.recipient_ids);
  const strategy=String(row.strategy) as 'assignee'|'creator'|'reviewers'|'dispatchers';
  const allowed=module==='contact'||module==='quote'?['assignee','dispatchers']:module==='import'?['creator','reviewers','dispatchers']:module==='media'?['creator','dispatchers']:['creator','reviewers'];
  if(!allowed.includes(strategy))return bad('Chiến lược người nhận không phù hợp nguồn nghiệp vụ.');
  if(!Array.isArray(row.event_types)||!row.event_types.length||row.event_types.length>eventTypes.length||row.event_types.some(type=>!eventTypes.includes(type as typeof eventTypes[number])))return bad('Sự kiện thông báo không hợp lệ.');
  if(row.event_types.some(type=>accountSecurityEventTypes.includes(type as typeof accountSecurityEventTypes[number])))return bad('Kênh bảo mật tài khoản là bắt buộc, không thuộc quy tắc tùy chỉnh.');
  if(module!=='import'&&row.event_types.includes('apply_failed'))return bad('Lỗi áp dụng lô nhập chỉ thuộc phân hệ import.');
  if(module!=='media'&&row.event_types.some(type=>String(type).startsWith('media_')))return bad('Sự kiện media chỉ thuộc đợt media.');
  if(module==='media'&&row.event_types.some(type=>!['created','media_progress','media_attention','media_completed','sla_reminder','sla_escalated'].includes(String(type))))return bad('Đợt media chỉ dùng các mốc xử lý và thời hạn thật của media.');
  if(!['page_content','project','service'].includes(module)&&row.event_types.some(type=>String(type).startsWith('content_')))return bad('Mốc công bố nội dung chỉ thuộc phân hệ nội dung.');
  if(['page_content','project','service'].includes(module)&&row.event_types.some(type=>!['created','review_requested','review_decided','content_published','content_unpublished','archived','restored','sla_reminder','sla_escalated'].includes(String(type))))return bad('Nội dung chỉ dùng các transition thực của quy trình duyệt và công bố.');
  if(['reviewers','dispatchers'].includes(strategy)&&active&&!recipients.length)return bad('Quy tắc đang bật cần người nhận có trách nhiệm được chỉ định.');
  if(['assignee','creator'].includes(strategy)&&recipients.length)return bad('Người nhận được xác định từ nguồn, không nhập account thay thế.');
  return{name:name(row.name),source_module:module,event_types:[...new Set(row.event_types as string[])].sort(),strategy,recipient_ids:recipients,priority:priority(row.priority),active};
}
export function normalizeSlaRule(value:unknown){
  const row=object(value,['name','source_module','enabled','statuses','anchor','duration_minutes','calendar','pause_on_waiting_customer','reminder_minutes','priority','escalation_after_minutes','escalation_recipient_ids']);
  const module=source(row.source_module),allowedStatuses=module==='contact'||module==='quote'?['new','in_progress']:module==='import'?['created','validated','in_review','ready_to_apply']:module==='media'?['open','partially_applied']:['page_content','project','service'].includes(module)?['pending_review','approved']:['pending_review'];
  if(!Array.isArray(row.statuses)||!row.statuses.length||row.statuses.some(status=>!allowedStatuses.includes(String(status))))return bad('SLA chỉ áp dụng cho trạng thái nghiệp vụ đang mở đã khai báo.');
  const anchor=String(row.anchor);if(!(module==='contact'||module==='quote'?['created','assigned','first_handling']:module==='media'?['created']:['created','review_requested']).includes(anchor))return bad('Mốc SLA phải có sự kiện thật; không dùng updated_at làm thời điểm xử lý.');
  if(['media','page_content','project','service'].includes(module)&&row.pause_on_waiting_customer===true)return bad('Phân hệ này không có tương tác chờ khách để tạm dừng SLA.');
  const recipients=accountIds(row.escalation_recipient_ids);
  const escalation=row.escalation_after_minutes==null?null:integer(row.escalation_after_minutes,1,525600);
  if((recipients.length>0)!==(escalation!==null))return bad('Cần chỉ định cả mốc chuyển cấp và người có trách nhiệm nhận chuyển cấp.');
  return{name:name(row.name),source_module:module,enabled:bool(row.enabled),statuses:[...new Set(row.statuses as string[])].sort(),anchor:anchor as 'created'|'assigned'|'first_handling'|'review_requested',duration_minutes:integer(row.duration_minutes,1,525600),calendar:normalizeCalendar(row.calendar),pause_on_waiting_customer:bool(row.pause_on_waiting_customer),reminder_minutes:integer(row.reminder_minutes,10,10080),priority:priority(row.priority),escalation_after_minutes:escalation,escalation_recipient_ids:recipients};
}

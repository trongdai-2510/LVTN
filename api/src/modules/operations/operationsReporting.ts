import type {Knex} from 'knex';
import {AppError} from '../../common/errors/app-error';
import {inProgressWorkStatuses,terminalWorkStatuses,type WorkSource} from './operationsPolicy';
import {workSources} from './operationsRules';

const invalid=()=>new AppError({code:'VALIDATION_ERROR',message:'Bộ lọc báo cáo vận hành chưa hợp lệ.',statusCode:400});
export function operationsReportFilter(input:unknown){
  if(!input||typeof input!=='object'||Array.isArray(input))throw invalid();const row=input as Record<string,unknown>;
  if(Object.keys(row).some(key=>!['source','deleted_scope','assignee_page'].includes(key))||Object.values(row).some(value=>typeof value!=='string'))throw invalid();
  if(row.source&&!workSources.includes(row.source as WorkSource)||row.deleted_scope&&!['active','deleted','all'].includes(String(row.deleted_scope))||row.assignee_page&&(!/^[1-9]\d{0,5}$/.test(String(row.assignee_page))))throw invalid();
  return{source:row.source?row.source as WorkSource:undefined,deleted_scope:(row.deleted_scope||'active')as 'active'|'deleted'|'all',assignee_page:Number(row.assignee_page||1)};
}
// Keep one row per task even when several SLA rules and an appointment apply.
export function withWorkDeadlines(trx: Knex.Transaction, union: Knex.QueryBuilder) {
  return trx.from(union.as('w'))
    .joinRaw(`left join lateral (
      select d.due_at, r.name
      from operations_deadline d
      join operations_sla_rule r on r.id = d.rule_id and r.version = d.rule_version
      where r.enabled and d.state in ('pending','overdue')
        and d.source_module = w.source_module and d.source_record_id = w.source_record_id
        and d.source_version = w.source_version
      order by d.due_at, d.rule_id limit 1
    ) as sla on true`)
    .select('w.*', {sla_name: 'sla.name', due_at: trx.raw('least(w.appointment, sla.due_at)')});
}
export function workStateSql(trx:Knex.Transaction,alias='w'){
  return trx.raw("case when ?? is not null or ??=any(?::text[]) then 'done' when coalesce(??,false) then 'blocked' when ??=any(?::text[]) then 'in_progress' else 'work_pending' end",[`${alias}.deleted_at`,`${alias}.source_status`,terminalWorkStatuses,`${alias}.blocked`,`${alias}.source_status`,inProgressWorkStatuses]);
}
const keys=['total','work_pending','in_progress','blocked','done','overdue','due_soon','without_deadline']as const;
function counts(row:Record<string,unknown>|undefined){return Object.fromEntries(keys.map(key=>[key,Number(row?.[key]??0)]))as Record<typeof keys[number],number>;}
const definitions={
  snapshot:'Ảnh chụp trạng thái hiện tại theo cùng quyền và quan hệ trách nhiệm với Công việc; không phải xu hướng thay đổi hay đánh giá hiệu suất nhân sự. Mỗi cặp phân hệ/bản ghi được đếm một lần.',
  states:'Chờ xử lý, đang xử lý, bị chặn và đã kết thúc là bốn nhóm không trùng. Lưu trữ chỉ được tính khi chọn phạm vi có lưu trữ. Trạng thái kết thúc không phải doanh thu hoặc bán hàng.',
  deadlines:'Mỗi việc đang mở và không bị chặn được tính một lần theo mốc gần nhất giữa lịch hẹn với khách và hạn xử lý đang áp dụng.',
  missing:'Việc chưa có cả lịch hẹn lẫn hạn xử lý sẽ không tính là quá hạn.',
  assignees:'Phân công chỉ thống kê liên hệ và báo giá, là hai nguồn có assigned_to thực; phân hệ khác giữ người tạo/người duyệt tại nguồn. Tên nhân sự là người được giao hiện tại, không phải người đã xử lý đầu tiên.',
  scope:'Mặc định tính tất cả ngày tạo, loại bản lưu trữ. Scope không mở rộng từ quyền đọc thành trách nhiệm; không trả tiêu đề, ghi chú, số điện thoại hay ID bản ghi nghiệp vụ.'
};
export async function readOperationsReport(trx:Knex.Transaction,modules:readonly WorkSource[],queries:Knex.QueryBuilder[],filter:ReturnType<typeof operationsReportFilter>){
  const asOf=((await trx.raw('select transaction_timestamp() as instant')).rows[0].instant as Date).toISOString();
  const empty={counts:counts(undefined),by_source:[],by_assignee:[],assignee_pagination:{page:filter.assignee_page,page_size:20,total:0},capabilities:modules,filters:filter,as_of:asOf,definitions};if(!queries.length)return empty;
  const source=trx.queryBuilder().unionAll(queries,true),base=withWorkDeadlines(trx,source).select({work_state:workStateSql(trx)});
  if(filter.deleted_scope==='active')base.whereNull('w.deleted_at');if(filter.deleted_scope==='deleted')base.whereNotNull('w.deleted_at');
  const rows=()=>trx.from(base.clone().as('m'));
  const aggregate=()=>trx.raw("count(*) as total,count(*) filter(where m.work_state='work_pending') as work_pending,count(*) filter(where m.work_state='in_progress') as in_progress,count(*) filter(where m.work_state='blocked') as blocked,count(*) filter(where m.work_state='done') as done,count(*) filter(where m.work_state in ('work_pending','in_progress') and m.due_at<?::timestamptz) as overdue,count(*) filter(where m.work_state in ('work_pending','in_progress') and m.due_at>=?::timestamptz and m.due_at<=?::timestamptz+interval '24 hours') as due_soon,count(*) filter(where m.work_state in ('work_pending','in_progress') and m.due_at is null) as without_deadline",[asOf,asOf,asOf]);
  const total=await rows().select(aggregate()).first(),sources=await rows().groupBy('m.source_module').select('m.source_module',aggregate()).orderBy('m.source_module');
  const assigneeBase=()=>rows().whereIn('m.source_module',['contact','quote']);const groups=assigneeBase().groupBy('m.source_module','m.assigned_to').select('m.source_module','m.assigned_to');
  const assigneeCount=await trx.from(groups.as('groups')).count('* as total').first();
  const assigned=await assigneeBase().leftJoin('admin_user as owner','owner.logic_user_id','m.assigned_to').groupBy('m.source_module','m.assigned_to').select('m.source_module','m.assigned_to',trx.raw('max(owner.display_name) as assignee_name'),aggregate()).orderBy('total','desc').orderBy('m.source_module').orderBy('m.assigned_to','asc','first').limit(20).offset((filter.assignee_page-1)*20);
  return{...empty,counts:counts(total),by_source:sources.map(row=>({source_module:row.source_module,...counts(row)})),by_assignee:assigned.map(row=>({source_module:row.source_module,assigned_to:row.assigned_to==null?null:Number(row.assigned_to),assignee_name:row.assignee_name??null,...counts(row)})),assignee_pagination:{...empty.assignee_pagination,total:Number(assigneeCount?.total??0)}};
}

import type {Knex} from 'knex';
import type {KnexService} from '../../db/knex.service';
import {authorizeEffectiveActor} from '../../common/permissions/effective-access';
import {AppError} from '../../common/errors/app-error';
import {requestReportFilter,type RequestReportFilter,type ReportSource} from './requestReportPolicy';

function requestScope(trx:Knex.Transaction,source:ReportSource,filter:RequestReportFilter){
  const query=trx(`${source}_request as r`).where('r.created_at','>=',filter.start).where('r.created_at','<',filter.end);
  if(filter.deleted_scope==='active')query.whereNull('r.deleted_at');if(filter.deleted_scope==='deleted')query.whereNotNull('r.deleted_at');
  if(filter.status)query.where('r.status',filter.status);if(filter.assigned_to!==undefined)query.where('r.assigned_to',filter.assigned_to);
  if(filter.product_group_id||filter.product_variant_id||filter.brand_id||filter.category_id){
    if(source!=='quote')query.whereRaw('false');
    else query.whereExists(trx('quote_item as item').join('product_group as g','g.id','item.product_group_id').whereRaw('item.quote_request_id=r.id').whereNull('item.deleted_at').modify(q=>{if(filter.product_group_id)q.where('g.id',filter.product_group_id);if(filter.product_variant_id)q.where('item.product_variant_id',filter.product_variant_id);if(filter.brand_id)q.where('g.brand_id',filter.brand_id);if(filter.category_id)q.whereIn('g.category_id',trx('product_category').where('id',filter.category_id).orWhere('parent_id',filter.category_id).select('id'));}));
  }
  return query;
}
function events(trx:Knex.Transaction,source:ReportSource,asOf:string,filter:RequestReportFilter,canReadInteractions:boolean){return trx('business_event as e').join(`${source}_request as parent`,'parent.id','e.source_record_id').where('e.source_module',source).whereIn('e.source_record_id',requestScope(trx,source,filter).select('r.id')).modify(query=>{if(!canReadInteractions)query.whereNot('e.type','interaction_recorded');}).whereRaw('e.occurred_at>=parent.created_at').where('e.occurred_at','<=',asOf).groupBy('e.source_record_id').select('e.source_record_id',trx.raw("min(e.occurred_at) filter(where e.type='assignee_changed' and e.payload->>'next_assignee' is not null) as first_assignment_at"),trx.raw("min(e.occurred_at) filter(where e.type in ('internal_note_added','interaction_recorded') or (e.type='status_changed' and e.payload->>'next_status'='in_progress')) as first_handling_at"),trx.raw("min(e.occurred_at) filter(where e.type='status_changed' and e.payload->>'next_status'='done') as first_completion_at"));}
const statuses=['new','in_progress','done','spam','invalid'];
const timingColumns={assignment:'first_assignment_at',first_handling:'first_handling_at',completion:'first_completion_at'}as const;
const iso=(value:unknown)=>value instanceof Date?value.toISOString():value==null?null:String(value);
export async function requestReport(connection:KnexService,actorId:string,input:unknown){
  const filter=requestReportFilter(input),asOf=new Date().toISOString();
  return connection.db.transaction(async trx=>{
    const actor=await authorizeEffectiveActor(trx,actorId,[]),capabilities=(['contact','quote']as const).filter(source=>actor.permissions.includes(`${source}.read`));
    const owner=actor.roles.includes('super_admin')?undefined:actor.logic_user_id;
    if(owner!==undefined)filter.assigned_to=owner;
    const forbidden=()=>new AppError({code:'AUTH_FORBIDDEN',message:'Bạn không có quyền xem nguồn hoặc bộ lọc báo cáo này.',statusCode:403});
    if (!capabilities.length || (filter.source && !capabilities.includes(filter.source))) throw forbidden();
    if((filter.product_group_id||filter.product_variant_id||filter.brand_id||filter.category_id)&&!actor.permissions.includes('product_group.read'))throw forbidden();
    if(filter.product_variant_id&&!actor.permissions.includes('product_variant.read'))throw forbidden();
    const sources=capabilities.filter(source=>(!filter.source||source===filter.source)&&(!(filter.product_group_id||filter.product_variant_id||filter.brand_id||filter.category_id)||source==='quote'));
    const modules=[];const rowQueries:Knex.QueryBuilder[]=[],series=new Map<string,{contact:number;quote:number}>(),assignees=new Map<number,string>();let assigneesTruncated=false;
    for(let instant=Date.parse(filter.from+'T00:00:00Z');instant<=Date.parse(filter.to+'T00:00:00Z');instant+=86400000)series.set(new Date(instant).toISOString().slice(0,10),{contact:0,quote:0});
    for(const source of sources){
      const base=()=>requestScope(trx,source,filter),scopedEvents=events(trx,source,asOf,filter,actor.permissions.includes(`${source}_interaction.read`));
      const options=await requestScope(trx,source,{...filter,assigned_to:owner}).join('admin_user as u','u.logic_user_id','r.assigned_to').distinct('u.logic_user_id','u.display_name').orderBy('u.display_name').limit(501);
      if(options.length>500)assigneesTruncated=true;for(const user of options.slice(0,500))assignees.set(Number(user.logic_user_id),user.display_name);
      const totals=await base().select(trx.raw('count(*)::integer as total'),...statuses.map(status=>trx.raw('count(*) filter(where r.status=?)::integer as ??',[status,`status_${status}`]))).first();
      const measured=base().leftJoin(scopedEvents.clone().as('e'),'e.source_record_id','r.id');
      for(const[key,column]of Object.entries(timingColumns)){measured.select(trx.raw('count(??)::integer as ??',[`e.${column}`,`${key}_measured`]),trx.raw('round(avg(extract(epoch from (??-r.created_at))/60)::numeric,2) as ??',[`e.${column}`,`${key}_minutes`]));}
      const timing=await measured.first();
      const daily=await base().groupByRaw("timezone('Asia/Ho_Chi_Minh',r.created_at)::date").select(trx.raw("timezone('Asia/Ho_Chi_Minh',r.created_at)::date::text as day"),trx.raw('count(*)::integer as total'));
      for(const row of daily){const current=series.get(row.day);if(current)current[source]=Number(row.total);}
      modules.push({source,total:Number(totals.total),statuses:Object.fromEntries(statuses.map(status=>[status,Number(totals[`status_${status}`])])),timings:Object.fromEntries(Object.keys(timingColumns).map(key=>[key,{average_minutes:timing[`${key}_minutes`]==null?null:Number(timing[`${key}_minutes`]),measured:Number(timing[`${key}_measured`]),missing:Number(totals.total)-Number(timing[`${key}_measured`])}]))});
      rowQueries.push(base().leftJoin(scopedEvents.as('e'),'e.source_record_id','r.id').leftJoin('admin_user as owner','owner.logic_user_id','r.assigned_to').select('r.id',trx.raw('?::text as source',[source]),'r.full_name as title','r.status','r.assigned_to','owner.display_name as assignee_name','r.created_at','r.deleted_at','e.first_assignment_at','e.first_handling_at','e.first_completion_at'));
    }
    const total=modules.reduce((sum,row)=>sum+row.total,0),rows=rowQueries.length?await trx.from(trx.queryBuilder().unionAll(rowQueries,true).as('requests')).select('*').orderBy('created_at','desc').orderBy('source').orderBy('id').limit(20).offset((filter.page-1)*20):[];
    return{capabilities,assignee_options_truncated:assigneesTruncated||assignees.size>500,assignee_options:[...assignees].slice(0,500).map(([id,name])=>({id,name})),assignee_options_limit:500,range:{from:filter.from,to:filter.to,timezone:'Asia/Ho_Chi_Minh',start_inclusive:filter.start,end_exclusive:filter.end},filters:filter,as_of:asOf,modules,series:[...series].map(([day,counts])=>({day,...counts})),items:rows.map(row=>({...row,created_at:iso(row.created_at),deleted_at:iso(row.deleted_at),first_assignment_at:iso(row.first_assignment_at),first_handling_at:iso(row.first_handling_at),first_completion_at:iso(row.first_completion_at),route:`/${row.source==='contact'?'contacts':'quotes'}/${row.id}`})),pagination:{page:filter.page,page_size:20,total},definitions:{request_count:'Mỗi ID yêu cầu được đếm một lần; số dòng sản phẩm không làm tăng số báo giá.',cohort:'Lọc theo ngày tạo yêu cầu tại Việt Nam; trạng thái và người phụ trách là giá trị hiện tại.',timings:'Phút thực từ ngày tạo đến sự kiện đầu tiên đã ghi: phân công, xử lý (note/tương tác/chuyển đang xử lý), hoàn tất. Mốc thiếu được loại khỏi trung bình và ghi số thiếu; không dùng updated_at.',scope:'Theo quyền đọc của từng nguồn; loại bản lưu trữ trừ khi bộ lọc yêu cầu.',outcome:'Hoàn tất xử lý không có nghĩa đã bán hàng, doanh thu hoặc khách truy cập duy nhất.'}};
  },{isolationLevel:'repeatable read'});
}

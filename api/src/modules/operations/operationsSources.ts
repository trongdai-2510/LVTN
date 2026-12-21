import type { Knex } from 'knex';
import type { KnexService } from '../../db/knex.service';
import { LogicUserReferenceRepository } from '../../common/users/logic-user-reference.repository';
import { hasPrivilegedWorkflowAuthority } from '../../common/workflow/workflow-approval.guard';
import {mediaCountersMany} from '../mediaIntake/mediaOperations';
export {sourceReadPermissions} from './operationsPolicy';
import type { CurrentUser } from '../../common/auth/auth.types';
import type { OperationsActor, OperationsSource, NotificationSource } from './operationsPolicy';
import { revisionBlockedSql,revisionRequiresVariantReadSql,revisionRequiresImportReadSql } from '../product-group/productRevisionSql';

export interface SourceView extends OperationsSource {title:string;route:string;created_at:string;assignee_name:string|null;customer_id:string|null;product_group_id?:string;media_counts?:{total:number;applied:number;failed:number;unmatched:number;skipped:number}}
type Database = Knex | Knex.Transaction;
const iso=(value:unknown)=>value instanceof Date?value.toISOString():String(value??'');
export function operationsActor(user:CurrentUser & {logic_user_id:number|null}):OperationsActor {
  return{manages_requests:user.roles.includes('super_admin'),id:user.id,logic_user_id:user.logic_user_id,active:user.status==='active'&&user.roles.length===1,permissions:user.permissions,can_review_content:hasPrivilegedWorkflowAuthority(user),can_review_products:hasPrivilegedWorkflowAuthority(user)&&['product_group.read','product_group.update'].every(code=>user.permissions.includes(code))};
}
export async function loadSources(db:Database,module:NotificationSource,ids:readonly string[],lock=false):Promise<Map<string,SourceView>> {
  const result=new Map<string,SourceView>();if(!ids.length)return result;
  if(ids.length>100)throw new Error('SOURCE_BATCH_LIMIT');
  if(module==='account'){
    const query=db('admin_user').whereIn('id',[...ids]).orderBy('id').select('id','status','created_at','deleted_at',db.raw('updated_at::text as version'));if(lock)query.forShare();
    for(const row of await query)result.set(row.id,{module,id:row.id,exists:true,title:'Tài khoản của bạn',status:row.status,deleted_at:row.deleted_at?iso(row.deleted_at):null,assigned_to:null,assignee_name:null,version:row.version,creator_id:null,created_at:iso(row.created_at),route:'/notifications?source=account',customer_id:null});
    return result;
  }
  if(module==='contact'||module==='quote'){
    const query=db(`${module}_request`).whereIn('id',[...ids]).orderBy('id').select('id','full_name','status','assigned_to','created_at','deleted_at','version','customer_id');if(lock)query.forShare();const rows=await query;
    const logicIds=[...new Set(rows.flatMap(row=>row.assigned_to==null?[]:[Number(row.assigned_to)]))];
    const eligible=await new LogicUserReferenceRepository({db} as unknown as KnexService).listAssignableUsers(`${module}.read`,`${module}.update_status`,logicIds);
    const eligibility=new Set(eligible.map(user=>user.id));
    const users=logicIds.length?await db('admin_user').whereIn('logic_user_id',logicIds).select('id','logic_user_id','display_name'):[];
    for(const row of rows)result.set(row.id,{module,id:row.id,exists:true,title:row.full_name,status:row.status,deleted_at:row.deleted_at?iso(row.deleted_at):null,assigned_to:row.assigned_to==null?null:Number(row.assigned_to),assignee_eligible:row.assigned_to==null?true:eligibility.has(Number(row.assigned_to)),assignee_name:users.find(u=>u.logic_user_id===row.assigned_to)?.display_name??null,version:row.version,creator_id:null,created_at:iso(row.created_at),route:`/${module==='contact'?'contacts':'quotes'}/${row.id}`,customer_id:row.customer_id});
    return result;
  }
  if(module==='import'){
    const query=db('import_batch').whereIn('id',[...ids]).orderBy('id').select('id','batch_name','source_file_name','status','uploaded_by','created_at','deleted_at',db.raw('updated_at::text as version'));if(lock)query.forShare();const rows=await query;
    const creatorIds=[...new Set(rows.flatMap(r=>r.uploaded_by==null?[]:[r.uploaded_by]))];
    const creators=creatorIds.length?await db('admin_user').whereIn('logic_user_id',creatorIds).select('id','logic_user_id'):[];
    const conflicts=await db('data_conflict').whereIn('import_batch_id',[...ids]).where({status:'open'}).whereNull('deleted_at').groupBy('import_batch_id').select('import_batch_id').count('* as total');
    const attempts=await db('business_event').whereIn('import_batch_id',[...ids]).whereIn('type',['applied','apply_failed','review_decided','review_requested']).distinctOn('import_batch_id').select('id','import_batch_id','type').orderBy('import_batch_id').orderBy('sequence','desc');
    for(const row of rows)result.set(row.id,{module,id:row.id,exists:true,title:row.batch_name||row.source_file_name,status:row.status,deleted_at:row.deleted_at?iso(row.deleted_at):null,assigned_to:null,assignee_name:null,version:row.version,creator_id:creators.find(u=>u.logic_user_id===row.uploaded_by)?.id??null,created_at:iso(row.created_at),route:`/import/${row.id}`,customer_id:null,latest_failure_event_id:attempts.find(attempt=>attempt.import_batch_id===row.id&&attempt.type==='apply_failed')?.id??null,blocker_reason:conflicts.some(c=>c.import_batch_id===row.id&&Number(c.total)>0)?'Lô nhập còn xung đột chưa xử lý.':attempts.some(attempt=>attempt.import_batch_id===row.id&&attempt.type==='apply_failed')?'Lần áp dụng gần nhất chưa thành công. Mở lô nhập để kiểm tra.':null});
    return result;
  }
  if(module==='media'){
    const query=db('media_intake_batch as b').leftJoin('admin_user as a','a.logic_user_id','b.created_by').whereIn('b.id',[...ids]).orderBy('b.id').select('b.id','b.batch_name','b.status','b.import_batch_id','b.deleted_at','b.created_at',db.raw('b.updated_at::text as version'),'a.id as creator_id');if(lock)query.forShare('b');const rows=await query;
    const attention=await db('business_event').whereIn('media_batch_id',[...ids]).where({type:'media_attention'}).distinctOn('media_batch_id').select('id','media_batch_id').orderBy('media_batch_id').orderBy('sequence','desc');
    const counters=await mediaCountersMany(db,rows.map(row=>row.id));
    for(const row of rows){const counts=counters.get(row.id);result.set(row.id,{module,id:row.id,exists:true,title:row.batch_name||'Đợt media',status:row.status,deleted_at:row.deleted_at?iso(row.deleted_at):null,assigned_to:null,assignee_name:null,version:row.version,creator_id:row.creator_id??null,created_at:iso(row.created_at),route:`/media?batch_id=${row.id}`,customer_id:null,media_counts:counts?{total:counts.total_files,applied:counts.processed_files,failed:counts.failed_files,unmatched:counts.unmatched_files,skipped:counts.skipped_files}:undefined,requires_import_read:!!row.import_batch_id,latest_attention_event_id:attention.find(event=>event.media_batch_id===row.id)?.id??null,blocker_reason:counts?.failed_files?`${counts.failed_files} tệp chưa áp dụng được. Mở đợt media để kiểm tra.`:counts?.unmatched_files?`${counts.unmatched_files} tệp chưa xác định được đích gán.`:null});}
    return result;
  }
  if(['page_content','project','service'].includes(module)){
    const pending=module==='page_content'?"exists(select 1 from page_content_change pc where pc.page_content_id=p.id and pc.status='pending_review')":'false';
    const query=db(`${module} as p`).leftJoin('admin_user as a','a.logic_user_id','p.created_by').whereIn('p.id',[...ids]).orderBy('p.id').select('p.id','p.title','p.created_at','p.deleted_at','a.id as creator_id',db.raw('p.updated_at::text as version'),db.raw(`case when ${pending} then 'pending_review' when p.publish_status in ('published','archived') then p.publish_status else p.review_status end as status`));if(lock)query.forShare('p');
    for(const row of await query)result.set(row.id,{module,id:row.id,exists:true,title:row.title,status:row.status,deleted_at:row.deleted_at?iso(row.deleted_at):null,assigned_to:null,assignee_name:null,version:row.version,creator_id:row.creator_id??null,created_at:iso(row.created_at),route:`/${module==='page_content'?'page-contents':module==='project'?'projects':'services'}/${row.id}`,customer_id:null});return result;
  }
  if(module!=='product_revision')throw new Error('OPERATIONS_SOURCE_UNSUPPORTED');
  const discovered=await db('product_group_revision').whereIn('id',[...ids]).select('id','product_group_id');
  const groupsQuery=db('product_group').whereIn('id',[...new Set(discovered.map(row=>row.product_group_id))]).orderBy('id').select('*');if(lock)groupsQuery.forShare();const groups=await groupsQuery;
  const revisionsQuery=db('product_group_revision as s').join('product_group as g','g.id','s.product_group_id').whereIn('s.id',[...ids]).orderBy('s.id').select('s.id','s.product_group_id','s.author_id','s.status','s.submitted_at','s.decided_at','s.base_fingerprint',{blocked:revisionBlockedSql(db,'s','g'),requires_variant_read:revisionRequiresVariantReadSql(db,'s'),requires_import_read:revisionRequiresImportReadSql(db,'s')});if(lock)revisionsQuery.forShare('s');const revisions=await revisionsQuery;
  for(const row of revisions){const group=groups.find(g=>g.id===row.product_group_id);if(!group)continue;result.set(row.id,{module,id:row.id,product_group_id:row.product_group_id,exists:true,title:group.name,status:row.status,deleted_at:group.deleted_at?iso(group.deleted_at):null,assigned_to:null,assignee_name:null,version:`${row.base_fingerprint}:${row.status}:${iso(row.decided_at)}`,creator_id:row.author_id,created_at:iso(row.submitted_at),route:`/product-groups/${row.product_group_id}?revision=${row.id}`,customer_id:null,requires_variant_read:row.requires_variant_read,requires_import_read:row.requires_import_read,blocker_reason:row.blocked?'Bản công bố đã đổi; cần đối chiếu bản sửa.':null});}
  return result;
}

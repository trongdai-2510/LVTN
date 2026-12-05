import type {Knex} from 'knex';
import {authorizeEffectiveActor} from '../../common/permissions/effective-access';
import {AppError} from '../../common/errors/app-error';
import {hasPrivilegedWorkflowAuthority,requiresPrivilegedWorkflowTransition} from '../../common/workflow/workflow-approval.guard';
import {appendBusinessEvent} from './operationsEvents';
type State={id:string;review_status:string;publish_status:string;deleted_at:Date|string|null};
export type EditorialSource='page_content'|'project'|'service';
export async function assertContentWriteVersion(trx:Knex.Transaction,source:EditorialSource,id:string,expected?:string){
  if(expected===undefined)return;
  if(typeof expected!=='string'||expected.length>64||!Number.isFinite(Date.parse(expected)))throw new AppError({code:'VALIDATION_ERROR',message:'Phiên bản nội dung không hợp lệ.',statusCode:400});
  // Compare in PostgreSQL: JavaScript Date truncates the stored microseconds.
  const matches=await trx(source).where({id}).whereRaw('updated_at=?::timestamptz',[expected]).first('id');
  if(!matches)throw new AppError({code:'CONTENT_VERSION_CONFLICT',message:'Nội dung đã được thay đổi bởi một phiên quản trị khác. Hãy tải lại dữ liệu mới trước khi lưu tiếp.',statusCode:409});
}
async function authorizeMutation(trx:Knex.Transaction,logicId:number,source:EditorialSource,permission:string){
  const reference=await trx('admin_user').where({logic_user_id:logicId}).first('id');
  if(!reference)throw new AppError({code:'AUTH_FORBIDDEN',message:'Tài khoản không còn quyền sửa nội dung.',statusCode:403});
  return authorizeEffectiveActor(trx,reference.id,[permission.startsWith('project_gallery.')?'project_gallery.read':`${source}.read`,permission]);
}
export async function authorizeContentOperation(trx:Knex.Transaction,logicId:number,operation:'create'|'update'|'archive'|'restore',input:{review_status?:unknown;publish_status?:unknown}={},source:EditorialSource='page_content'){
  const actor=await authorizeMutation(trx,logicId,source,`${source}.${operation}`);
  if(requiresPrivilegedWorkflowTransition(input)&&!hasPrivilegedWorkflowAuthority(actor))throw new AppError({code:'AUTH_FORBIDDEN',message:'Bạn không còn quyền duyệt hoặc công bố nội dung.',statusCode:403});
  return actor;
}
export async function authorizeContentChildOperation(trx:Knex.Transaction,logicId:number,source:'project'|'service',permission:'project_gallery.create'|'project_gallery.update'|'project_gallery.archive'|'project_gallery.restore'|'project_product_group.update'|'service_product_group.update'){
  if(!permission.startsWith(source+'_'))throw new Error('EDITORIAL_CHILD_PERMISSION_INVALID');
  return authorizeMutation(trx,logicId,source,permission);
}
export async function recordContentTransitions(trx:Knex.Transaction,id:string,actorId:string,before:State|null,source:EditorialSource='page_content'){
  const after=await trx<State>(source).where({id}).first();if(!after)return;
  const event=(type:string,payload:Record<string,unknown>={})=>appendBusinessEvent(trx,source,id,type,actorId,payload);
  if(!before)await event('created');
  if(Boolean(before?.deleted_at)!==Boolean(after.deleted_at)&&before){await event(after.deleted_at?'archived':'restored');if(after.deleted_at)return;}
  if(before?.review_status!==after.review_status&&after.review_status!=='draft')await event(after.review_status==='pending_review'?'review_requested':'review_decided',{previous_status:before?.review_status??'draft',next_status:after.review_status});
  if(before?.publish_status!==after.publish_status&&(after.publish_status==='published'||before?.publish_status==='published'))await event(after.publish_status==='published'?'content_published':'content_unpublished',{previous_status:before?.publish_status??'unpublished',next_status:after.publish_status});
}

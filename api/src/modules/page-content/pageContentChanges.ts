import {createHash} from 'node:crypto';
import type {Knex} from 'knex';
import {AppError} from '../../common/errors/app-error';
import {authorizeEffectiveActor} from '../../common/permissions/effective-access';
import {appendBusinessEvent} from '../operations/operationsEvents';
import type {PageContentMutationInput,PageContentRecord} from './page-content.types';

const fields=['title','slug','content_type','excerpt','content_html','featured_image_file_id','seo_title','seo_description','seo_og_image_file_id','news_category_id','published_at','is_featured','extra_blocks'] as const;
const fail=(code:string,message:string)=>new AppError({code,message,statusCode:409});
export function pageContentFingerprint(row:PageContentRecord){
  return createHash('sha256').update(JSON.stringify([...fields,'review_status','publish_status','deleted_at'].map(field=>row[field as keyof PageContentRecord]))).digest('hex');
}
export async function submitPageChange(trx:Knex.Transaction,current:PageContentRecord,input:PageContentMutationInput,actorId:string){
  const patch=Object.fromEntries(fields.filter(field=>input[field]!==undefined&&JSON.stringify(input[field])!==JSON.stringify(current[field])).map(field=>[field,input[field]]));
  const existing=await trx('page_content_change').where({page_content_id:current.id,actor_id:actorId,status:'pending_review',base_fingerprint:pageContentFingerprint(current)}).whereRaw('patch=?::jsonb',[JSON.stringify(patch)]).first('id');
  if(existing)return existing.id as string;
  const before=Object.fromEntries(Object.keys(patch).map(field=>[field,current[field as keyof PageContentRecord]]));
  const [change]=await trx('page_content_change').insert({page_content_id:current.id,actor_id:actorId,base_fingerprint:pageContentFingerprint(current),before_data:JSON.stringify(before),patch:JSON.stringify(patch)}).returning('id');
  await appendBusinessEvent(trx,'page_content',current.id,'review_requested',actorId,{change_id:change.id,next_status:'pending_review'});
  return change.id as string;
}
export async function reviewPageChange(trx:Knex.Transaction,id:string,changeId:string,decision:'approve'|'reject',reason:string,actorId:string,apply:(patch:PageContentMutationInput,current:PageContentRecord,logicId:number)=>Promise<void>){
  const actor=await authorizeEffectiveActor(trx,actorId,['page_content.read','page_content.update']);
  if(!actor.roles.includes('super_admin'))throw new AppError({code:'AUTH_FORBIDDEN',message:'Chỉ Super Admin được duyệt thay đổi nội dung.',statusCode:403});
  const current=await trx<PageContentRecord>('page_content').where({id}).whereNull('deleted_at').forUpdate().first();
  const change=await trx('page_content_change').where({id:changeId,page_content_id:id}).forUpdate().first();
  if(!current||!change)throw fail('NOT_FOUND','Không tìm thấy trang hoặc thay đổi cần duyệt.');
  if(change.status!=='pending_review')throw fail('PAGE_CHANGE_DECIDED','Thay đổi này đã được xử lý. Tải lại trang để xem kết quả.');
  if(decision==='approve'){
    if(change.base_fingerprint!==pageContentFingerprint(current))throw fail('PAGE_CHANGE_STALE','Nội dung trang đã đổi sau khi gửi duyệt. Người gửi cần đối chiếu và gửi lại; chưa áp dụng thay đổi này.');
    if(actor.logic_user_id==null)throw fail('AUTH_FORBIDDEN','Tài khoản duyệt chưa có hồ sơ người dùng hợp lệ.');
    await apply(change.patch,current,actor.logic_user_id);
  }
  const status=decision==='approve'?'approved':'rejected';
  await trx('page_content_change').where({id:changeId}).update({status,reviewed_by:actorId,reviewed_at:trx.fn.now(),reason:reason||null});
  const remaining=await trx('page_content_change').where({page_content_id:id,status:'pending_review'}).first('id');
  const nextStatus=remaining?'pending_review':decision==='approve'?'published':['published','archived'].includes(current.publish_status)?current.publish_status:current.review_status;
  if(decision==='reject'||current.review_status==='approved')await appendBusinessEvent(trx,'page_content',id,'review_decided',actorId,{change_id:changeId,next_status:nextStatus,decision:status,reason:reason||null});
  return {status,page_content_id:id};
}

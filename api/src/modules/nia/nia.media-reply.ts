import type {Knex} from 'knex';
import {aiError} from './ai.config';
import {fingerprint,uuid,requirePermissions,NiaPolicy} from './nia.policy';
import type {Evidence} from './nia.tools';
import {mediaCode} from './nia.media-sources';

export interface MediaReply {workflow_id:string;item_id:string;answer:string;product_group_id?:string;product_variant_id?:string|null}
export interface SavedMediaReply {request:MediaReply;batch_id:string;filename:string;kind:'image'|'document';selection?:{product_group_id:string;product_variant_id:string|null;fingerprint:string;label:string}}
type Row=Record<string,unknown>;
const object=(value:unknown):Row=>value&&typeof value==='object'&&!Array.isArray(value)?value as Row:{};
export function replyModelCode(answer:string){
  const value=answer.trim().replace(/^(?:đúng(?: là)?|là|mã(?: model| sản phẩm)?(?: đúng)?(?: là|:)?|model(?: đúng)?(?: là|:)?|ảnh(?: này)? là|tệp(?: này)? là)\s+/i,'').replace(/[.!]$/,'');
  return /^[a-z0-9][a-z0-9/_.+ -]{1,79}$/i.test(value)?mediaCode(value):null;
}
export function mediaReplyFingerprint(before:unknown){
  const target=object(before),item=object(target.item),group=object(target.group),variant=object(target.variant),file=object(target.file);
  return fingerprint({item_id:item.id,item_updated_at:item.updated_at,file_id:file.id,file_name:file.original_filename,file_updated_at:file.updated_at,group_id:group.id,group_model:group.model_code,group_updated_at:group.updated_at,variant_id:variant.id??null,variant_model:variant.model_code??null,variant_updated_at:variant.updated_at??null});
}
export function mediaReplyConfirmsTarget(reply:SavedMediaReply|undefined,preview:unknown){
  const before=object(object(preview).before),selection=reply?.selection;
  return Boolean(selection&&object(before.item).id===reply?.request.item_id&&object(before.item).batch_id===reply?.batch_id&&object(before.group).id===selection.product_group_id&&(object(before.variant).id??null)===selection.product_variant_id&&mediaReplyFingerprint(before)===selection.fingerprint);
}
export async function bindMediaReply(db:Knex.Transaction,policy:NiaPolicy,actorId:string,conversationId:string,context:Row,request:MediaReply):Promise<SavedMediaReply>{
  if(!request||Object.keys(request).some(key=>!['workflow_id','item_id','answer','product_group_id','product_variant_id'].includes(key))||typeof request.answer!=='string'||!request.answer.trim()||request.answer.length>1000)throw aiError('VALIDATION_ERROR','Cần câu trả lời cho đúng tệp.',400);
  uuid(request.workflow_id);uuid(request.item_id);
  const actor=await policy.actor(actorId,db);requirePermissions(actor,['file.read','product_group.read','product_variant.read']);
  const latest=await db('nia_workflow').where({conversation_id:conversationId}).orderBy('created_at','desc').first();
  if(!latest||latest.id!==request.workflow_id||!['partial','completed'].includes(latest.status)||context.resource!=='media'||latest.context?.resource==='media'&&latest.context.id!==context.id)throw aiError('NIA_MEDIA_REPLY_STALE','Công việc đã đổi. Tải lại câu hỏi của NIA trước khi trả lời.',409);
  const sources:Evidence[]=latest.checkpoint?.evidence??[];
  for(const source of sources)requirePermissions(actor,source.required_permissions);
  const seen=sources.flatMap(source=>{
    const data=object(source.data),items=source.tool_name==='media_batch'&&object(data.batch).id===context.id?data.items:source.tool_name==='media_apply_matches'&&data.batch_id===context.id?data.missing_examples:[];
    return Array.isArray(items)?items.filter(row=>object(row).id===request.item_id||object(row).item_id===request.item_id):[];
  });
  if(!seen.length)throw aiError('NIA_UNVERIFIED_TARGET','Tệp này không nằm trong câu hỏi NIA đang chờ trả lời.',400);
  const item=await db('media_intake_item').where({id:request.item_id,batch_id:context.id}).whereIn('status',['pending','suggested','unmatched']).forShare().first();
  const file=item?await db('file_metadata').where({id:item.file_id}).whereNull('deleted_at').forShare().first('id','original_filename','mime_type','updated_at'):null;
  if(!item||!file)throw aiError('NIA_MEDIA_REPLY_STALE','Tệp đã được xử lý hoặc thay đổi. Tải lại câu hỏi hiện tại.',409);
  if(!seen.some(row=>object(row).file_id===file.id))throw aiError('NIA_MEDIA_REPLY_STALE','Tệp đã được thay thế. Tải lại câu hỏi hiện tại.',409);
  if(!file.mime_type.startsWith('image/')&&file.mime_type!=='application/pdf')throw aiError('VALIDATION_ERROR','NIA chỉ gán ảnh hoặc PDF ở bước này.',400);
  const saved:SavedMediaReply={request,batch_id:String(context.id),filename:file.original_filename,kind:file.mime_type==='application/pdf'?'document':'image'};
  let groupId=request.product_group_id,variantId=request.product_variant_id;
  if(!groupId){
    const code=replyModelCode(request.answer);
    if(code){
      const variants=await db('product_variant as v').join('product_group as g','g.id','v.product_group_id').where({'v.status':'active','g.status':'active'}).whereNull('v.deleted_at').whereNull('g.deleted_at').whereRaw("regexp_replace(upper(coalesce(v.model_code,'')),'[^A-Z0-9]','','g')=?",[code]).select('v.id','v.product_group_id').limit(2);
      const groups=await db('product_group as g').where({'g.status':'active'}).whereNull('g.deleted_at').whereRaw("regexp_replace(upper(coalesce(g.model_code,'')),'[^A-Z0-9]','','g')=?",[code]).whereNotExists(db('product_variant as v').select(db.raw('1')).whereRaw('v.product_group_id=g.id').where('v.status','active').whereNull('v.deleted_at')).select('g.id').limit(2);
      if(variants.length+groups.length===1){groupId=variants[0]?.product_group_id??groups[0].id;variantId=variants[0]?.id??null;}
    }
  }
  if(groupId){
    requirePermissions(actor,[saved.kind==='image'?'product_group.update':'technical_document.create']);
    const group=await db('product_group').where({id:uuid(groupId),status:'active'}).whereNull('deleted_at').forShare().first('id','name','model_code','updated_at','publish_status');
    if(!group)throw aiError('NOT_FOUND','Sản phẩm đã chọn không còn hoạt động.',404);
    const variants=await db('product_variant').where({product_group_id:group.id,status:'active'}).whereNull('deleted_at').forShare().select('id','model_code','variant_name','updated_at');
    const variant=variantId?variants.find(row=>row.id===uuid(variantId)):variantId===undefined&&variants.length===1?variants[0]:null;
    if(variantId&&!variant||!variant&&variants.length)throw aiError('NIA_MEDIA_MODEL_REQUIRED','Chọn đúng model nhận ảnh trong sản phẩm này.',400);
    saved.selection={product_group_id:group.id,product_variant_id:variant?.id??null,label:[group.name,variant?.model_code??group.model_code].filter(Boolean).join(' · '),fingerprint:mediaReplyFingerprint({item,file,group,variant})};
  }else if(request.product_variant_id)throw aiError('VALIDATION_ERROR','Cần chọn sản phẩm trước khi chọn model.',400);
  return saved;
}

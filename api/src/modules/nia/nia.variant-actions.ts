import type {Knex} from 'knex';
import type {KnexService} from '../../db/knex.service';
import {VariantBulkAttributesService} from '../product-variant/variantBulkAttributes.service';
import {normalizeBulkAttributeInput} from '../product-variant/variantBulkAttributePolicy';
import {aiError} from './ai.config';
import {uuid,minimize} from './nia.policy';

export interface VariantAttributeAction{attribute_name:string;attribute_value:string;add_if_missing:boolean;}
export function normalizeVariantAttributeAction(target:string,value:unknown):VariantAttributeAction{
  if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).some(key=>!['attribute_name','attribute_value','add_if_missing'].includes(key)))throw aiError('VALIDATION_ERROR','Chỉ được đề xuất đúng tên và giá trị một thuộc tính.',400);
  const input=normalizeBulkAttributeInput({...value,variant_ids:[target],request_key:target});
  return{attribute_name:input.attribute_name,attribute_value:input.attribute_value,add_if_missing:input.add_if_missing};
}
function service(trx:Knex.Transaction){return new VariantBulkAttributesService({db:trx}as unknown as KnexService);}

export async function prepareVariantAttribute(trx:Knex.Transaction,actor:string,target:string,value:VariantAttributeAction,key:string){
  const job=await service(trx).preview(actor,{...value,variant_ids:[target],request_key:key}),row=job.rows[0];
  if(row.status!=='ready')throw aiError('NIA_VARIANT_NOT_READY',row.reason,409);
  if(row.before!==null&&row.before.length>4000)throw aiError('NIA_VARIANT_NOT_READY','Giá trị nguồn quá dài để đối chiếu trong NIA. Hãy dùng trình sửa biến thể.',409);
  await assertVariantPreviewLive(trx,actor,{bulk_preview_id:job.id});
  return{expires_at:job.expires_at,target:{bulk_preview_id:job.id,input:job.input,row},preview:{bulk_preview_id:job.id,product_group_id:row.group_id,model_code:row.model_code,
    field:value.attribute_name,before:row.before,after:value.attribute_value,
    warning:'Chỉ sửa đúng thuộc tính này. Model, mã nội bộ, giá, ảnh và trạng thái giữ nguyên. Sản phẩm đã công bố sẽ gửi bản sửa chờ người có quyền duyệt.'}};
}
export async function readVariantAttributeTarget(trx:Knex.Transaction,actor:string,preview:unknown){
  const id=uuid((preview as Record<string,unknown>)?.bulk_preview_id);
  // This read and apply share an outer NIA transaction. Take the write lock
  // immediately; a retained SHARE lock followed by an upgrade can deadlock
  // against a concurrent direct bulk application.
  await trx('product_variant_attribute_bulk').where({id,actor_id:actor}).forUpdate().first('id');
  const job=await service(trx).read(actor,id);
  return{bulk_preview_id:job.id,input:job.input,row:job.rows[0]};
}
export async function assertVariantPreviewLive(trx:Knex.Transaction,actor:string,preview:unknown){
  const id=uuid((preview as Record<string,unknown>)?.bulk_preview_id),row=await trx('product_variant_attribute_bulk').where({id,actor_id:actor}).first(trx.raw('expires_at<=clock_timestamp() as expired'));
  if(!row||row.expired)throw aiError('NIA_PROPOSAL_EXPIRED','Bản xem trước thuộc tính đã hết hạn; không ghi thay đổi.',409);
}
/** Technical values are not contact details. Preserve the complete bounded
 * diff, including digits and suffixes, while continuing to remove secrets. */
export function safeVariantPreview(input:unknown){
  const raw=input as Record<string,unknown>;
  return Object.fromEntries(['bulk_preview_id','product_group_id','model_code','field','before','after','warning'].map(key=>[key,minimize(raw[key],0,false,4000)]));
}
export function safeVariantProposal(input:{spec:unknown;preview:unknown}){
  const safe=minimize(input)as Record<string,unknown>,spec=input.spec as {resource:string;value:VariantAttributeAction};
  if(spec.resource!=='variant')return safe;
  return{...safe,preview:safeVariantPreview(input.preview),spec:{...minimize(spec)as Record<string,unknown>,value:{...spec.value,attribute_value:minimize(spec.value.attribute_value,0,false,4000)}}};
}
export async function confirmVariantAttribute(trx:Knex.Transaction,actor:string,target:string,preview:unknown){
  const id=uuid((preview as Record<string,unknown>)?.bulk_preview_id),job=await service(trx).apply(actor,id,{variant_ids:[target]}),row=job.rows[0];
  if(row.variant_id!==target||!['applied','pending_review'].includes(row.status))throw aiError(row.status==='conflicted'?'NIA_STALE_PROPOSAL':'NIA_COMMIT_UNVERIFIED',row.message||row.reason,409);
  return{state:row.status,product_group_id:row.group_id,...(row.revision_id?{revision_id:row.revision_id}:{})};
}

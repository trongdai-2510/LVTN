import type {Knex} from 'knex';
import type {KnexService} from '../../db/knex.service';
import type {CurrentUser} from '../../common/auth/auth.types';
import {authorizeEffectiveActor} from '../../common/permissions/effective-access';
import {AppError} from '../../common/errors/app-error';
import {ProductGroupRepository} from '../product-group/product-group.repository';
import {ProductGroupService} from '../product-group/product-group.service';
import {loadProductChildSource,mutateProductChild,type ProductChildSource} from '../product-group/productChildRevision';
import {parseProductChildEdit,productChildFingerprint,type ProductChildEdit} from '../product-group/productChildRevisionPolicy';
import {lockProductGroupReferenceRows} from '../product-group/productGroupTransactionGuard';
import {normalizeMediaDecision,type MediaDecision} from './mediaIntakeDecision';

export interface MediaImagePreview{group_id:string;fingerprint:string;edit:ProductChildEdit|null;existing_record_id:string|null;requires_review:boolean;}
export interface MediaConfirmation{version:1;file_fingerprint:string;image_previews:MediaImagePreview[];}
export interface MediaAppliedResult{kind:'image'|'document';product_group_id:string;product_variant_id:string|null;record_id:string;added:boolean;revision_id?:string;review_status?:'pending_review'|'published'|'rejected'|'unavailable';}
export function mediaSourceConflict(message:string):never{throw new AppError({code:'MEDIA_INTAKE_CONFLICT',message,statusCode:409});}
export async function mediaActor(trx:Knex.Transaction,id:string,decision?:MediaDecision){
  const codes=['product_group.read','product_variant.read','file.read'];
  for(const attachment of decision?.attachments??[]){const code=attachment.kind==='image'?'product_group.update':'technical_document.create';if(!codes.includes(code))codes.push(code);}
  return authorizeEffectiveActor(trx,id,codes);
}

/** Batch/item locks precede this helper. All target parents/references and files
 * are locked in one order before the original attachment repositories run. */
export async function lockMediaProducts(trx:Knex.Transaction,decision:MediaDecision,fileId:string){
  const ids=[...new Set(decision.attachments.map(attachment=>attachment.product_group_id))].sort();
  const groups=ids.length?await trx('product_group').whereIn('id',ids).orderBy('id').forUpdate().select('*'):[];
  if(groups.length!==ids.length||groups.some(group=>group.deleted_at||group.status!=='active'))mediaSourceConflict('Sản phẩm đích không còn hoạt động.');
  await lockProductGroupReferenceRows(trx,groups);
  const variantIds=[...new Set(decision.attachments.flatMap(attachment=>attachment.product_variant_id?[attachment.product_variant_id]:[]))].sort();
  const variants=variantIds.length?await trx('product_variant').whereIn('id',variantIds).orderBy('id').forUpdate().select('id','product_group_id','status','deleted_at'):[];
  if(variants.length!==variantIds.length||decision.attachments.some(attachment=>attachment.product_variant_id&&!variants.some(variant=>variant.id===attachment.product_variant_id&&variant.product_group_id===attachment.product_group_id&&!variant.deleted_at&&variant.status==='active')))mediaSourceConflict('Biến thể đã đổi nhóm hoặc không còn hoạt động.');
  const sources=new Map<string,ProductChildSource>();
  for(const id of ids.filter(id=>decision.attachments.some(attachment=>attachment.kind==='image'&&attachment.product_group_id===id)))sources.set(id,await loadProductChildSource(trx,id,'gallery'));
  const groupFileIds=groups.flatMap(group=>[group.thumbnail_file_id,group.seo_og_image_file_id]).filter((id):id is string=>typeof id==='string');
  const fileIds=[...new Set([fileId,...groupFileIds,...[...sources.values()].flatMap(source=>source.rows.map(row=>String(row.file_id)))])].sort();
  const files=await trx('file_metadata').whereIn('id',fileIds).orderBy('id').forUpdate().select('*',trx.raw('updated_at::text as exact_updated_at'));
  const file=files.find(file=>file.id===fileId);if(!file||file.deleted_at)mediaSourceConflict('File nguồn không còn hoạt động.');
  return{groups,sources,file};
}
export async function prepareMediaConfirmation(trx:Knex.Transaction,decision:MediaDecision,fileId:string,actorId:string):Promise<MediaConfirmation>{
  const {groups,sources,file}=await lockMediaProducts(trx,decision,fileId),previews:MediaImagePreview[]=[];
  normalizeMediaDecision(decision,String(file.mime_type));
  const repository=new ProductGroupRepository({db:trx}as unknown as KnexService);
  for(const attachment of decision.attachments.filter(attachment=>attachment.kind==='image')){
    if(attachment.kind!=='image')continue;
    if(!String(file.mime_type).startsWith('image/'))mediaSourceConflict('File nguồn không còn là ảnh.');
    const source=sources.get(attachment.product_group_id)!,group=groups.find(group=>group.id===attachment.product_group_id)!;
    const rows=[...source.rows].sort((a,b)=>Number(a.sort_order)-Number(b.sort_order)||new Date(String(a.created_at)).getTime()-new Date(String(b.created_at)).getTime()||String(a.id).localeCompare(String(b.id)));
    const existing=rows.find(row=>row.file_id===fileId);
    if(existing&&existing.product_variant_id!==attachment.product_variant_id)mediaSourceConflict('Ảnh đã nằm trong thư viện với phạm vi biến thể khác.');
    if(attachment.set_thumbnail&&group.thumbnail_file_id&&group.thumbnail_file_id!==fileId)mediaSourceConflict('Sản phẩm đã có ảnh đại diện khác. Hãy chỉnh trong sản phẩm.');
    if(!existing&&rows.length>=80)mediaSourceConflict('Thư viện đã đạt giới hạn 80 ảnh. Hãy dọn thư viện trước khi thêm.');
    const images=rows.map(row=>({file_id:String(row.file_id),product_variant_id:row.product_variant_id as string|null,alt_text:row.alt_text as string|null}));
    if(!existing)images.push({file_id:fileId,product_variant_id:attachment.product_variant_id,alt_text:null});
    const thumbnail=attachment.set_thumbnail&&!group.thumbnail_file_id?fileId:undefined;
    const edit=existing&&!thumbnail?null:parseProductChildEdit({kind:'gallery.replace',images,...(thumbnail?{thumbnail_file_id:thumbnail}:{})});
    if(edit)await repository.lockGalleryInputs(group.id,[...new Set(images.flatMap(image=>image.product_variant_id?[image.product_variant_id]:[]))],images.map(image=>image.file_id),actorId);
    previews.push({group_id:group.id,fingerprint:productChildFingerprint(source),edit,existing_record_id:existing?String(existing.id):null,requires_review:group.review_status==='approved'&&group.publish_status==='published'&&edit!==null});
  }
  return{version:1,file_fingerprint:productChildFingerprint(file),image_previews:previews};
}
export async function applyConfirmedImage(trx:Knex.Transaction,actor:CurrentUser,attachment:Extract<MediaDecision['attachments'][number],{kind:'image'}>,fileId:string,confirmation:MediaConfirmation,source:ProductChildSource):Promise<MediaAppliedResult>{
  const preview=confirmation.image_previews.find(preview=>preview.group_id===attachment.product_group_id);
  if(!preview||preview.fingerprint!==productChildFingerprint(source))mediaSourceConflict('Thư viện hoặc trạng thái công bố đã đổi sau xác nhận. Hãy xác nhận file lại.');
  const result:MediaAppliedResult={kind:'image',product_group_id:attachment.product_group_id,product_variant_id:attachment.product_variant_id,record_id:preview.existing_record_id??'',added:false};
  if(!preview.edit)return result;
  const edit=parseProductChildEdit(preview.edit);
  if(edit.kind!=='gallery.replace'||!edit.images?.some(image=>image.file_id===fileId&&image.product_variant_id===attachment.product_variant_id))mediaSourceConflict('Bản xem trước gán ảnh không khớp quyết định. Hãy xác nhận lại.');
  const repository=new ProductGroupRepository({db:trx}as unknown as KnexService);
  await repository.lockGalleryInputs(attachment.product_group_id,[...new Set(edit.images!.flatMap(image=>image.product_variant_id?[image.product_variant_id]:[]))],edit.images!.map(image=>image.file_id),actor.id);
  const outcome=await mutateProductChild(trx,{group_id:attachment.product_group_id,actor_id:actor.id,edit,expected_fingerprint:preview.fingerprint},async current=>{
    const bound={db:current}as unknown as KnexService,products=new ProductGroupRepository(bound);
    const images=await products.replaceProductImages(attachment.product_group_id,edit.images!,false);
    if(edit.thumbnail_file_id)await new ProductGroupService(products).updateProductGroup(attachment.product_group_id,{thumbnail_file_id:edit.thumbnail_file_id},actor);
    return images.find(image=>image.file_id===fileId)!.id;
  });
  return outcome.kind==='pending_review'?{...result,record_id:outcome.revision.id,revision_id:outcome.revision.id,review_status:'pending_review'}:{...result,record_id:outcome.result,added:true};
}

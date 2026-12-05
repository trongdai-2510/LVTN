import type {Knex} from 'knex';
import type {KnexService} from '../../db/knex.service';
import {ProductVariantRepository} from '../product-variant/product-variant.repository';
import {normalizeRequiredText,VARIANT_ATTRIBUTE_NAME_MAX_LENGTH} from '../product-variant/product-variant.guardrails';
import {loadProductChildSource,type ProductChildSource} from './productChildRevision';
import {productChildFingerprint,type ProductChildEdit} from './productChildRevisionPolicy';
import {revisionError} from './productRevisionPolicy';
import {ProductVariantService} from '../product-variant/product-variant.service';
import {ProductGroupService} from './product-group.service';
import {ProductGroupRepository} from './product-group.repository';
import type {CurrentUser} from '../../common/auth/auth.types';
import type {UpdateProductVariantDto} from '../product-variant/product-variant.dto';
import type {CreateProductHighlightSpecDto,UpdateProductHighlightSpecDto} from './product-group.dto';

export async function publishProductChild(trx:Knex.Transaction,groupId:string,edit:ProductChildEdit,before:ProductChildSource,reviewer:CurrentUser){
  if(edit.kind==='gallery.replace')return publishGalleryChild(trx,groupId,edit,before,reviewer);
  if(edit.kind.startsWith('highlight.'))return publishHighlightChild(trx,groupId,edit,before,reviewer);
  if(edit.kind!=='variant.update')return publishAttributeChild(trx,groupId,edit,before);
  if(!edit.variant_id||!before.variant||before.scope!=='variant')throw revisionError('PRODUCT_CHILD_REVISION_INVALID','Phạm vi biến thể trong bản sửa không hợp lệ.',400);
  const connection={db:trx} as unknown as KnexService,repository=new ProductVariantRepository(connection);
  const service=new ProductVariantService(repository,new ProductGroupService(new ProductGroupRepository(connection)));
  const saved=await service.updateProductVariant(edit.variant_id,edit.values as UpdateProductVariantDto,reviewer,true);
  if('revision'in saved)throw revisionError('PRODUCT_REVISION_COMMIT_FAILED','Bản sửa chưa được áp dụng.');
  const after=await loadProductChildSource(trx,saved.product_variant.product_group_id,'variant',edit.variant_id);
  const expected={...before.variant,...edit.values};delete expected.image_file_id;
  const ignored=new Set(['updated_at','exact_updated_at','technical_fact_epoch']);
  const wrong=Object.entries(expected).some(([key,value])=>!ignored.has(key)&&JSON.stringify(after.variant?.[key])!==JSON.stringify(value));
  const sameGroup=before.variant.product_group_id===after.variant?.product_group_id,imageChange=edit.values?.image_file_id;
  let imagesWrong=sameGroup&&imageChange===undefined&&productChildFingerprint(before.images)!==productChildFingerprint(after.images);
  if(imageChange!==undefined){
    const ordered=[...before.images].sort((a,b)=>Number(a.sort_order)-Number(b.sort_order)||new Date(String(a.created_at)).getTime()-new Date(String(b.created_at)).getTime());
    const primary=ordered[0],expectedPrimary=imageChange===null?ordered[1]?.file_id??null:imageChange;
    const secondary=before.images.filter(row=>row.id!==primary?.id),secondaryIds=new Set(secondary.map(row=>row.id));
    const expectedCount=before.images.length+(imageChange===null?-1:primary?0:1);
    imagesWrong=saved.product_variant.image_file_id!==expectedPrimary||after.images.length!==expectedCount||sameGroup&&productChildFingerprint(secondary)!==productChildFingerprint(after.images.filter(row=>secondaryIds.has(row.id)));
  }
  if(wrong||productChildFingerprint(before.rows)!==productChildFingerprint(after.rows)||imagesWrong)throw revisionError('PRODUCT_REVISION_COMMIT_FAILED','Kết quả lưu biến thể khác bản sửa đã duyệt.');
  return{entity_type:'product_variant',entity_id:edit.variant_id,operation:edit.kind};
}

async function publishGalleryChild(trx:Knex.Transaction,groupId:string,edit:ProductChildEdit,before:ProductChildSource,reviewer:CurrentUser){
  if(before.scope!=='gallery'||!edit.images)throw revisionError('PRODUCT_CHILD_REVISION_INVALID','Phạm vi thư viện ảnh không hợp lệ.',400);
  const repository=new ProductGroupRepository({db:trx}as unknown as KnexService);
  const result=await new ProductGroupService(repository).replaceProductImages(groupId,{images:edit.images},reviewer,true);
  if('revision'in result)throw revisionError('PRODUCT_REVISION_COMMIT_FAILED','Thư viện ảnh chưa được công bố.');
  if(edit.thumbnail_file_id){
    await new ProductGroupService(repository).updateProductGroup(groupId,{thumbnail_file_id:edit.thumbnail_file_id},reviewer,true);
    const group=await trx('product_group').where({id:groupId}).first('thumbnail_file_id','review_status','publish_status');
    const usage=await trx('file_usage').where({entity_type:'product_group',entity_id:groupId,field_name:'thumbnail_file_id',file_id:edit.thumbnail_file_id}).whereNull('deleted_at').first('id');
    if(group.thumbnail_file_id!==edit.thumbnail_file_id||group.review_status!==before.group.review_status||group.publish_status!==before.group.publish_status||!usage)throw revisionError('PRODUCT_REVISION_COMMIT_FAILED','Ảnh đại diện chưa được công bố đầy đủ.');
  }
  await trx('product_group').where({id:groupId}).update({updated_at:trx.fn.now()});
  const after=await loadProductChildSource(trx,groupId,'gallery');
  const saved=[...after.rows].sort((a,b)=>Number(a.sort_order)-Number(b.sort_order));
  if(saved.length!==edit.images.length||saved.some((row,index)=>{
    const expected=edit.images![index],old=before.rows.filter(image=>image.file_id===row.file_id);
    return row.file_id!==expected.file_id||row.product_variant_id!==expected.product_variant_id||row.alt_text!==expected.alt_text||row.sort_order!==index||old.length>0&&!old.some(image=>image.id===row.id);
  }))throw revisionError('PRODUCT_REVISION_COMMIT_FAILED','Kết quả lưu thư viện ảnh khác bản sửa đã duyệt.');
  for(const row of saved){
    const usage=await trx('file_usage').where({entity_type:'product_image',entity_id:row.id,file_id:row.file_id,field_name:'file_id'}).whereNull('deleted_at').first('id');
    if(!usage)throw revisionError('PRODUCT_REVISION_COMMIT_FAILED','Ảnh đã lưu thiếu liên kết tệp.');
  }
  const activeIds=new Set(saved.map(row=>row.id));
  for(const row of before.rows.filter(row=>!activeIds.has(row.id))){
    const archived=await trx('product_image').where({id:row.id,product_group_id:groupId}).first('deleted_at');
    const activeUsage=await trx('file_usage').where({entity_type:'product_image',entity_id:row.id}).whereNull('deleted_at').first('id');
    if(!archived?.deleted_at||activeUsage)throw revisionError('PRODUCT_REVISION_COMMIT_FAILED','Ảnh cũ chưa được lưu trữ đầy đủ.');
  }
  return{entity_type:'product_group',entity_id:groupId,operation:edit.kind};
}

async function publishHighlightChild(trx:Knex.Transaction,groupId:string,edit:ProductChildEdit,before:ProductChildSource,reviewer:CurrentUser){
  if(before.scope!=='highlights')throw revisionError('PRODUCT_CHILD_REVISION_INVALID','Phạm vi thông số nổi bật không hợp lệ.',400);
  const repository=new ProductGroupRepository({db:trx} as unknown as KnexService),service=new ProductGroupService(repository);
  let changedId=edit.record_id;
  if(edit.kind==='highlight.create'){
    const result=await service.createProductHighlightSpec(groupId,{...edit.values,source_fingerprint:edit.source_fingerprint} as CreateProductHighlightSpecDto,reviewer,true);
    if('revision'in result||!result.highlight_spec)throw revisionError('PRODUCT_REVISION_COMMIT_FAILED','Thông số nổi bật chưa được lưu.');
    changedId=result.highlight_spec.id;
  }else if(edit.kind==='highlight.update')await service.updateProductHighlightSpec(groupId,edit.record_id!,edit.values as UpdateProductHighlightSpecDto,reviewer,true);
  else if(edit.kind==='highlight.archive')await service.archiveProductHighlightSpec(groupId,edit.record_id!,reviewer,{},true);
  else if(edit.kind==='highlight.reorder')await service.reorderProductHighlightSpecs(groupId,{items:edit.items!},reviewer,true);
  else throw revisionError('PRODUCT_CHILD_REVISION_UNSUPPORTED','Không hỗ trợ thao tác thông số nổi bật này.',400);
  await trx('product_group').where({id:groupId}).update({updated_at:trx.fn.now()});
  const after=await loadProductChildSource(trx,groupId,'highlights',edit.variant_id);
  const changed=new Set(edit.items?.map(item=>item.id)??(changedId?[changedId]:[]));
  const untouched=(rows:Array<Record<string,unknown>>)=>rows.filter(row=>!changed.has(String(row.id)));
  const expectedCount=before.rows.length+(edit.kind==='highlight.create'?1:edit.kind==='highlight.archive'?-1:0);
  let wrong=after.rows.length!==expectedCount||productChildFingerprint(before.variant)!==productChildFingerprint(after.variant)||productChildFingerprint(untouched(before.rows))!==productChildFingerprint(untouched(after.rows));
  if(edit.kind==='highlight.reorder'){
    for(const item of edit.items??[]){
      const row=after.rows.find(row=>row.id===item.id),old=before.rows.find(row=>row.id===item.id);
      const stable=(value:Record<string,unknown>|undefined)=>Object.fromEntries(Object.entries(value??{}).filter(([key])=>!['sort_order','updated_at','exact_updated_at'].includes(key)));
      wrong||=!row||row.sort_order!==item.sort_order||productChildFingerprint(stable(row))!==productChildFingerprint(stable(old));
    }
  }else{
    const row=await trx('product_highlight_spec').where({id:changedId,product_group_id:groupId}).first();
    wrong||=!row||(edit.kind==='highlight.archive'?!row.deleted_at:!!row.deleted_at||Object.entries(edit.values??{}).some(([key,value])=>row[key]!==value));
    if(edit.kind!=='highlight.create'){
      const old=before.rows.find(row=>row.id===changedId),ignored=new Set(['updated_at','exact_updated_at',...(edit.kind==='highlight.archive'?['deleted_at']:Object.keys(edit.values??{}))]);
      const stable=(value:Record<string,unknown>|undefined)=>Object.fromEntries(Object.entries(value??{}).filter(([key])=>!ignored.has(key)));
      wrong||=productChildFingerprint(stable(old))!==productChildFingerprint(stable(row));
    }
  }
  if(wrong)throw revisionError('PRODUCT_REVISION_COMMIT_FAILED','Kết quả lưu thông số nổi bật khác bản sửa đã duyệt.');
  return{entity_type:'product_highlight_spec',entity_id:changedId??groupId,operation:edit.kind};
}

function childText(field:string,value:unknown,maxLength?:number){
  if(typeof value!=='string')throw revisionError('PRODUCT_CHILD_REVISION_INVALID','Giá trị thông số trong bản sửa không hợp lệ.',400);
  return normalizeRequiredText(field,value,maxLength);
}

/** Called only inside the review service's actor/source-locked transaction. */
export async function publishAttributeChild(trx:Knex.Transaction,groupId:string,edit:ProductChildEdit,before:ProductChildSource) {
  if(!edit.kind.startsWith('attribute.')||before.scope!=='attributes'||!edit.variant_id||!before.variant)throw revisionError('PRODUCT_CHILD_REVISION_UNSUPPORTED','Loại bản sửa này chưa có thao tác công bố hợp lệ.',400);
  const repository=new ProductVariantRepository({db:trx} as unknown as KnexService),variantId=edit.variant_id;
  let changedId=edit.record_id;
  const values:Record<string,string|number>={};
  for(const [key,value]of Object.entries(edit.values??{})){
    if(key==='attribute_name')values[key]=childText(key,value,VARIANT_ATTRIBUTE_NAME_MAX_LENGTH);
    else if(key==='attribute_value')values[key]=childText(key,value);
    else if(key==='display_order'&&typeof value==='number')values[key]=value;
  }
  if(edit.kind==='attribute.create'){
    const created=await repository.createAttribute(variantId,{attribute_name:childText('attribute_name',values.attribute_name,VARIANT_ATTRIBUTE_NAME_MAX_LENGTH),attribute_value:childText('attribute_value',values.attribute_value),...(typeof values.display_order==='number'?{display_order:values.display_order}:{})},false);
    changedId=created.id;
  }else{
    if(!changedId||!before.rows.some(row=>row.id===changedId))throw revisionError('PRODUCT_REVISION_SOURCE_CHANGED','Không còn thông số cần xử lý trên biến thể này.');
    if(edit.kind==='attribute.update')await repository.updateAttribute(variantId,changedId,values,false);
    else if(edit.kind==='attribute.archive')await repository.archiveAttribute(variantId,changedId,false);
    else throw revisionError('PRODUCT_CHILD_REVISION_UNSUPPORTED','Không hỗ trợ thao tác thông số này.',400);
  }
  // Bump editor versions after a committed business change, keeping publication
  // and technical verification states separate from the content review.
  await trx('product_variant').where({id:variantId,product_group_id:groupId}).update({updated_at:trx.fn.now()});
  await trx('product_group').where({id:groupId}).update({updated_at:trx.fn.now()});
  const after=await loadProductChildSource(trx,groupId,'attributes',variantId);
  const untouchedBefore=before.rows.filter(row=>row.id!==changedId),untouchedAfter=after.rows.filter(row=>row.id!==changedId);
  const identity=(row:Record<string,unknown>|null)=>Object.fromEntries(Object.entries(row??{}).filter(([key])=>!['updated_at','exact_updated_at'].includes(key)));
  const row=await trx('variant_attribute').where({id:changedId,product_variant_id:variantId}).first();
  const expectedCount=before.rows.length+(edit.kind==='attribute.create'?1:edit.kind==='attribute.archive'?-1:0);
  if(!row||after.rows.length!==expectedCount||productChildFingerprint(untouchedBefore)!==productChildFingerprint(untouchedAfter)||productChildFingerprint(identity(before.variant))!==productChildFingerprint(identity(after.variant))||(edit.kind==='attribute.archive'?!row.deleted_at:!!row.deleted_at||Object.entries(values).some(([key,value])=>row[key]!==value)))throw revisionError('PRODUCT_REVISION_COMMIT_FAILED','Kết quả lưu thông số khác với bản sửa đã duyệt.');
  return{entity_type:'variant_attribute',entity_id:changedId,product_variant_id:variantId,operation:edit.kind};
}

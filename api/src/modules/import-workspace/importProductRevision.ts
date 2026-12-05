import type {Knex} from 'knex';
import type {CurrentUser} from '../../common/auth/auth.types';
import type {KnexService} from '../../db/knex.service';
import {authorizeEffectiveActor} from '../../common/permissions/effective-access';
import {specId} from '../technical-specs/technicalSpec.repository';
import {productChildFingerprint} from '../product-group/productChildRevisionPolicy';
import {revisionError,revisionSnapshot} from '../product-group/productRevisionPolicy';
import {lockAndAssertActiveProductGroupReferences} from '../product-group/productGroupTransactionGuard';
import {ProductGroupService} from '../product-group/product-group.service';
import {ProductGroupRepository} from '../product-group/product-group.repository';
import {ProductVariantService} from '../product-variant/product-variant.service';
import {ProductVariantRepository} from '../product-variant/product-variant.repository';
import type {UpdateProductGroupDto} from '../product-group/product-group.dto';
import type {UpdateProductVariantDto} from '../product-variant/product-variant.dto';
import {aggregateImportFields,selectImportFields,type ImportGroupPatch} from './importFieldPolicy';

export interface ImportProductEdit extends ImportGroupPatch{version:1;source_batch_id:string;preview_id:string;reviewed_by:string;}
export interface ImportProductSource{version:1;scope:'import_fields';group:Record<string,unknown>;variants:Array<{variant:Record<string,unknown>;rows:Array<Record<string,unknown>>}>;}
function invalid(message='Nội dung bản sửa import không hợp lệ.'):never{throw revisionError('IMPORT_PRODUCT_EDIT_INVALID',message,400);}
function object(raw:unknown):Record<string,unknown>{if(!raw||typeof raw!=='object'||Array.isArray(raw))return invalid();return raw as Record<string,unknown>;}
function keys(row:Record<string,unknown>,allowed:readonly string[]){if(Object.keys(row).some(key=>!allowed.includes(key)))invalid();}
function text(value:unknown,max:number){if(typeof value!=='string'||!value.trim()||value.length>max)invalid();return value as string;}
function order(value:unknown){if(typeof value!=='number'||!Number.isInteger(value)||value<0||value>32767)invalid();return value as number;}
/** A stored command is parsed again at publication. It cannot change model,
 * SKU, parent association, images, lifecycle or unselected attributes. */
export function parseImportProductEdit(input:unknown):ImportProductEdit{
  const raw=object(input);keys(raw,['version','source_batch_id','preview_id','reviewed_by','group_id','values','variants']);if(raw.version!==1)invalid();
  const values=object(raw.values);keys(values,['name','category_id','brand_id','short_description']);
  const groupValues:ImportGroupPatch['values']={};for(const [key,value]of Object.entries(values))groupValues[key as keyof typeof groupValues]=key.endsWith('_id')?specId(value):text(value,key==='short_description'?10000:255);
  if(!Array.isArray(raw.variants)||raw.variants.length>100)invalid();
  const variants=raw.variants.map(item=>{
    const row=object(item);keys(row,['variant_id','values','attributes']);const variantId=specId(row.variant_id),patch=object(row.values);keys(patch,['variant_name','public_price_mode','public_price_amount']);
    const mutation:ImportGroupPatch['variants'][number]['values']={};if(patch.variant_name!==undefined)mutation.variant_name=text(patch.variant_name,255);
    const hasMode=Object.prototype.hasOwnProperty.call(patch,'public_price_mode'),hasAmount=Object.prototype.hasOwnProperty.call(patch,'public_price_amount');if(hasMode!==hasAmount)invalid('Giá phải được đối chiếu và chọn cả chế độ lẫn số tiền.');
    if(hasMode){if(!['public_price','contact_for_quote'].includes(String(patch.public_price_mode))||(patch.public_price_mode==='contact_for_quote'?patch.public_price_amount!==null:typeof patch.public_price_amount!=='number'||!Number.isInteger(patch.public_price_amount)||patch.public_price_amount<1||patch.public_price_amount>2147483647))invalid();mutation.public_price_mode=patch.public_price_mode as 'public_price'|'contact_for_quote';mutation.public_price_amount=patch.public_price_amount as number|null;}
    if(!Array.isArray(row.attributes)||row.attributes.length>5000)invalid();
    const attributes=row.attributes.map(item=>{const attr=object(item);keys(attr,['record_id','attribute_name','attribute_value','display_order']);return{record_id:attr.record_id===null?null:specId(attr.record_id),attribute_name:text(attr.attribute_name,128),attribute_value:text(attr.attribute_value,4000),display_order:order(attr.display_order)};});
    if(new Set(attributes.map(attr=>attr.attribute_name.trim().normalize('NFC'))).size!==attributes.length||new Set(attributes.filter(attr=>attr.record_id).map(attr=>attr.record_id)).size!==attributes.filter(attr=>attr.record_id).length)invalid();
    if(!Object.keys(mutation).length&&!attributes.length)invalid();return{variant_id:variantId,values:mutation,attributes};
  });
  if(new Set(variants.map(row=>row.variant_id)).size!==variants.length||!Object.keys(groupValues).length&&!variants.length)invalid();
  const edit:ImportProductEdit={version:1,source_batch_id:specId(raw.source_batch_id),preview_id:specId(raw.preview_id),reviewed_by:specId(raw.reviewed_by),group_id:specId(raw.group_id),values:groupValues,variants};productChildFingerprint(edit);return edit;
}
export function importProductPermissions(edit:ImportProductEdit,write=false){return['import.read','product_group.read',...(write?['import.apply',...(Object.keys(edit.values).length?['product_group.update']:[])]:[]),...(edit.variants.length?['product_variant.read',...(write?['product_variant.update']:[])]:[])];}
/** Applied plans are immutable in PostgreSQL. Read without taking a plan lock
 * after a product lock: import apply owns batch/plan before product parents. */
export async function assertImportRevisionPlan(trx:Knex.Transaction,edit:ImportProductEdit,authorId:string,applied:boolean){
  const plan=await trx('import_field_preview').where({id:edit.preview_id,actor_id:authorId,import_batch_id:edit.source_batch_id}).first();
  if(!plan||plan.reviewed_by!==edit.reviewed_by||plan.status!==(applied?'applied':'reviewed'))throw revisionError('IMPORT_FIELD_REVIEW_REQUIRED','Không còn bản đối chiếu đã duyệt tương ứng với bản sửa này.');
  const selected=aggregateImportFields(selectImportFields(plan.snapshot.fields,plan.selected_keys)).find(group=>group.group_id===edit.group_id);
  if(!selected||productChildFingerprint(parseImportProductEdit({...selected,version:1,source_batch_id:edit.source_batch_id,preview_id:edit.preview_id,reviewed_by:edit.reviewed_by}))!==productChildFingerprint(edit))throw revisionError('IMPORT_FIELD_SOURCE_CHANGED','Nội dung bản sửa khác những trường đã chọn và duyệt.');
}
export function assertImportProductCapacity(source:ImportProductSource,edit:ImportProductEdit){
  const additions=edit.variants.reduce((count,variant)=>count+variant.attributes.filter(attribute=>attribute.record_id===null).length,0);
  // Include complete existing data, selected commands and a conservative bound
  // for UUIDs, ownership and exact timestamps of every new raw row.
  productChildFingerprint({source,edit,result_metadata_reserve:' '.repeat(4096+additions*512)});
  if(source.variants.reduce((count,row)=>count+row.rows.length,0)+additions>5000)throw revisionError('IMPORT_PRODUCT_SOURCE_LIMIT','Kết quả sau import vượt giới hạn thuộc tính của một nhóm. Hãy chia nhỏ lựa chọn.',413);
}
export async function loadImportProductSource(trx:Knex.Transaction,groupId:string,ids:readonly string[],mode:'share'|'update'='update'):Promise<ImportProductSource>{
  groupId=specId(groupId);const variantIds=[...new Set(ids.map(specId))].sort();if(variantIds.length!==ids.length||variantIds.length>100)invalid();
  const lock=(query:Knex.QueryBuilder)=>mode==='update'?query.forUpdate():query.forShare();
  const group=await lock(trx('product_group').where({id:groupId})).first();
  if(!group||group.deleted_at||mode==='update'&&group.status!=='active')throw revisionError('PRODUCT_REVISION_SOURCE_CHANGED','Nhóm sản phẩm không còn khả dụng.');
  if(mode==='update')await lockAndAssertActiveProductGroupReferences(trx,{category_id:group.category_id,brand_id:group.brand_id});
  const models:Array<Record<string,unknown>>=variantIds.length?await lock(trx('product_variant').whereIn('id',variantIds).where({product_group_id:groupId}).whereNull('deleted_at').orderBy('id')).select('*',trx.raw('updated_at::text as exact_updated_at')):[];
  if(models.length!==variantIds.length||mode==='update'&&models.some(model=>model.status!=='active'))throw revisionError('PRODUCT_REVISION_SOURCE_CHANGED','Model đã đổi nhóm, tạm ngưng hoặc được lưu trữ.');
  const rows:Array<Record<string,unknown>>=variantIds.length?await lock(trx('variant_attribute').whereIn('product_variant_id',variantIds).whereNull('deleted_at').orderBy('product_variant_id').orderBy('id')).limit(5001).select('*',trx.raw('updated_at::text as exact_updated_at')):[];
  if(rows.length>5000)throw revisionError('IMPORT_PRODUCT_SOURCE_LIMIT','Nhóm có quá nhiều thuộc tính để đối chiếu toàn bộ; không tạo bản sửa từ dữ liệu bị cắt.',413);
  const source:ImportProductSource={version:1,scope:'import_fields',group:{...revisionSnapshot(group),id:groupId,publication_epoch:String(group.technical_fact_epoch)},variants:models.map(model=>({variant:{...model,technical_fact_epoch:String(model.technical_fact_epoch)},rows:rows.filter(row=>row.product_variant_id===model.id)}))};productChildFingerprint(source);return source;
}
function published(row:Record<string,unknown>){return row.review_status==='approved'&&row.publish_status==='published';}
export async function submitImportProductRevision(trx:Knex.Transaction,input:ImportProductEdit,actorId:string){
  const edit=parseImportProductEdit(input);await authorizeEffectiveActor(trx,actorId,importProductPermissions(edit,true));
  await assertImportRevisionPlan(trx,edit,actorId,false);
  const source=await loadImportProductSource(trx,edit.group_id,edit.variants.map(row=>row.variant_id));
  assertImportProductCapacity(source,edit);
  if(!published(source.group)&&!source.variants.some(row=>published(row.variant)))return{kind:'applied' as const,result:await applyImportProductChanges(trx,edit,source,await authorizeEffectiveActor(trx,actorId,importProductPermissions(edit,true)),false)};
  // The caller supplies the reviewed immutable plan. Publication never takes a
  // batch/plan lock after the product parent, avoiding the inverse apply order.
  const patch={import_edit:edit},identity={product_group_id:edit.group_id,author_id:actorId,base_fingerprint:productChildFingerprint(source),patch_fingerprint:productChildFingerprint(patch),status:'pending_review'};
  const prior=await trx('product_group_revision').where(identity).first();if(prior)return{kind:'pending_review' as const,revision:prior};
  const [revision]=await trx('product_group_revision').insert({...identity,base_snapshot:JSON.stringify(source),patch:JSON.stringify(patch)}).returning('*');
  await trx('audit_log').insert({entity_type:'product_group_revision',entity_id:revision.id,actor_id:actorId,action:'create',new_value:JSON.stringify({status:'pending_review',product_group_id:edit.group_id,patch}),changed_fields:['import_edit']});
  const {appendBusinessEvent}=await import('../operations/operationsEvents');await appendBusinessEvent(trx,'product_revision',revision.id,'review_requested',actorId,{product_group_id:edit.group_id,import_batch_id:edit.source_batch_id});
  return{kind:'pending_review' as const,revision};
}
/** Mutate through the original repositories and compare the combined result.
 * Independent single-field publishers cannot share an obsolete common base. */
export async function applyImportProductChanges(trx:Knex.Transaction,edit:ImportProductEdit,before:ImportProductSource,actor:CurrentUser,publishing:boolean){
  if(before.group.id!==edit.group_id||before.variants.length!==edit.variants.length)invalid();
  const connection={db:trx}as unknown as KnexService,groups=new ProductGroupService(new ProductGroupRepository(connection)),repository=new ProductVariantRepository(connection),variants=new ProductVariantService(repository,groups);
  const ignored=new Set(['updated_at','exact_updated_at','updated_by','technical_fact_epoch']);
  const comparable=(row:Record<string,unknown>)=>Object.fromEntries(Object.entries(row).filter(([key])=>!ignored.has(key)));
  // The caller has compared the complete source under update locks. Group
  // cache invalidation may update child timestamps inside this transaction;
  // a second timestamp CAS against the pre-group row would reject our own edit.
  if(Object.keys(edit.values).length){const saved=await groups.updateProductGroup(edit.group_id,edit.values as UpdateProductGroupDto,actor,publishing);if('revision'in saved)throw revisionError('PRODUCT_REVISION_COMMIT_FAILED','Thay đổi nhóm chưa được áp dụng.');}
  const expected=new Map<string,Array<Record<string,unknown>>>();
  for(const patch of edit.variants){
    const source=before.variants.find(row=>row.variant.id===patch.variant_id);if(!source)invalid();const rows=source.rows.map(row=>({...row}));expected.set(patch.variant_id,rows);
    if(Object.keys(patch.values).length){const saved=await variants.updateProductVariant(patch.variant_id,patch.values as UpdateProductVariantDto,actor,publishing);if('revision'in saved)throw revisionError('PRODUCT_REVISION_COMMIT_FAILED','Thay đổi model chưa được áp dụng.');}
    for(const attribute of patch.attributes){
      if(attribute.record_id){const row=rows.find(row=>row.id===attribute.record_id);if(!row||row.attribute_name!==attribute.attribute_name||Number(row.display_order)!==attribute.display_order)throw revisionError('PRODUCT_REVISION_SOURCE_CHANGED','Thuộc tính đã đổi sau khi đối chiếu.');await repository.updateAttribute(patch.variant_id,attribute.record_id,{attribute_value:attribute.attribute_value},false);row.attribute_value=attribute.attribute_value;}
      else{if(rows.some(row=>String(row.attribute_name).trim().normalize('NFC')===attribute.attribute_name.trim().normalize('NFC')))throw revisionError('PRODUCT_REVISION_SOURCE_CHANGED','Thuộc tính đã có; không tự thêm bản trùng.');rows.push(await repository.createAttribute(patch.variant_id,{attribute_name:attribute.attribute_name,attribute_value:attribute.attribute_value,display_order:attribute.display_order},false)as unknown as Record<string,unknown>);}
    }
  }
  const after=await loadImportProductSource(trx,edit.group_id,edit.variants.map(row=>row.variant_id));
  const expectedGroup:Record<string,unknown>={...before.group,...edit.values};delete expectedGroup.publication_epoch;const afterGroup={...after.group};delete afterGroup.publication_epoch;
  let wrong=productChildFingerprint(expectedGroup)!==productChildFingerprint(afterGroup);
  for(const patch of edit.variants){const old=before.variants.find(row=>row.variant.id===patch.variant_id)!,current=after.variants.find(row=>row.variant.id===patch.variant_id)!;wrong ||= productChildFingerprint(comparable({...old.variant,...patch.values}))!==productChildFingerprint(comparable(current.variant));
    const orderRows=(rows:Array<Record<string,unknown>>)=>rows.map(comparable).sort((a,b)=>String(a.id).localeCompare(String(b.id)));
    wrong ||= productChildFingerprint(orderRows(expected.get(patch.variant_id)!))!==productChildFingerprint(orderRows(current.rows));}
  if(wrong)throw revisionError('PRODUCT_REVISION_COMMIT_FAILED','Kết quả import khác những trường đã chọn; đã hủy toàn bộ transaction.');
  await trx('audit_log').insert({entity_type:'product_group',entity_id:edit.group_id,actor_id:actor.id,action:'update',old_value:JSON.stringify({source_fingerprint:productChildFingerprint(before)}),new_value:JSON.stringify({import_batch_id:edit.source_batch_id,preview_id:edit.preview_id,selected:edit}),changed_fields:['import_fields']});
  return{product_group_id:edit.group_id,variant_ids:edit.variants.map(row=>row.variant_id),operation:'import_fields'};
}

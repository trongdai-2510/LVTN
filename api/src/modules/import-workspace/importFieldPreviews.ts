import type {Knex} from 'knex';
import {authorizeEffectiveActor} from '../../common/permissions/effective-access';
import {specId} from '../technical-specs/technicalSpec.repository';
import {lockTechnicalRuleCatalog} from '../technical-specs/technicalRuleLock';
import {revisionError} from '../product-group/productRevisionPolicy';
import {buildImportFieldSnapshot,importSnapshotHash,type ImportFieldSnapshot} from './importFieldSnapshot';
import {aggregateImportFields,selectImportFields} from './importFieldPolicy';
import {importProductPermissions,parseImportProductEdit,assertImportProductCapacity,loadImportProductSource,type ImportProductEdit} from './importProductRevision';

interface Plan{id:string;actor_id:string;import_batch_id:string;request_key:string;source_fingerprint:string;snapshot:ImportFieldSnapshot;selected_keys:string[];version:number;status:'preview'|'reviewed'|'applied';reviewed_by:string|null;expires_at:Date|string;result:unknown;}
const permissions=['import.read','product_group.read','product_variant.read'];
async function batchForUpdate(trx:Knex.Transaction,id:string){const batch=await trx('import_batch').where({id:specId(id)}).forUpdate().first('*',trx.raw('updated_at::text as exact_updated_at'));if(!batch||batch.deleted_at)throw revisionError('NOT_FOUND','Không tìm thấy lô nhập.',404);return batch;}
async function owned(trx:Knex.Transaction,batchId:string,actorId:string,id:string,lock=true):Promise<Plan>{const query=trx('import_field_preview').where({id:specId(id),import_batch_id:specId(batchId),actor_id:actorId});const row=await(lock?query.forUpdate():query.forShare()).first();if(!row)throw revisionError('NOT_FOUND','Không tìm thấy bản đối chiếu của bạn trong lô nhập.',404);return row;}
async function unexpired(trx:Knex.Transaction,plan:Plan){const now=await trx.select(trx.raw('clock_timestamp() as now')).first();if(new Date(plan.expires_at).getTime()<=new Date(now.now).getTime())throw revisionError('IMPORT_FIELD_PREVIEW_EXPIRED','Bản đối chiếu đã hết hạn. Hãy tạo lại trước khi duyệt hoặc áp dụng.');}
function version(plan:Plan,expected:unknown){if(!Number.isInteger(expected)||plan.version!==expected)throw revisionError('IMPORT_FIELD_VERSION_CHANGED','Lựa chọn đã đổi ở phiên khác. Hãy tải bản đối chiếu mới nhất.');}
function view(plan:Plan,page=1,search=''){
  const filtered=plan.snapshot.fields.filter(field=>!search||`${field.model_code??''} ${field.target_name??''} ${field.target_external_code??''} ${field.label}`.toLocaleLowerCase('vi').includes(search.toLocaleLowerCase('vi'))),pageSize=50;
  return{id:plan.id,version:plan.version,status:plan.status,expires_at:plan.expires_at,selected_keys:plan.selected_keys,result:plan.result,fields:filtered.slice((page-1)*pageSize,page*pageSize).map(({command,...field})=>({...field,proposed:field.after,after:plan.selected_keys.includes(field.key)?field.after:field.before})),pagination:{page,page_size:pageSize,total:filtered.length},summary:{total:plan.snapshot.fields.length,changed:plan.snapshot.fields.filter(field=>field.state==='changed').length,selected:plan.selected_keys.length}};
}
async function audit(trx:Knex.Transaction,actorId:string,plan:Plan,operation:string){await trx('audit_log').insert({entity_type:'import_batch',entity_id:plan.import_batch_id,actor_id:actorId,action:'update',new_value:JSON.stringify({operation,preview_id:plan.id,version:plan.version,selected_field_count:plan.selected_keys.length}),changed_fields:['field_preview']});}
export async function createImportFieldPreview(trx:Knex.Transaction,batchId:string,actorId:string,requestKey:string){
  batchId=specId(batchId);requestKey=specId(requestKey);await authorizeEffectiveActor(trx,actorId,[...permissions,'import.review']);await lockTechnicalRuleCatalog(trx,'read');
  const batch=await batchForUpdate(trx,batchId);await trx.raw('select pg_advisory_xact_lock(hashtextextended(?,0))',[`import-field:${actorId}:${requestKey}`]);
  const prior=await trx('import_field_preview').where({actor_id:actorId,request_key:requestKey}).first()as Plan|undefined;
  if(prior){if(prior.import_batch_id!==batchId)throw revisionError('IMPORT_FIELD_REQUEST_KEY_REUSED','Mã yêu cầu đã dùng cho lô nhập khác.');return view(prior);}
  if(batch.status!=='ready_to_apply')throw revisionError('IMPORT_NOT_READY','Hoàn tất duyệt lô nhập trước khi đối chiếu từng trường.');
  const snapshot=await buildImportFieldSnapshot(trx,batch,'share');
  const [plan]=await trx('import_field_preview').insert({actor_id:actorId,import_batch_id:batch.id,request_key:requestKey,source_fingerprint:importSnapshotHash(snapshot),snapshot:JSON.stringify(snapshot),expires_at:trx.raw("clock_timestamp()+interval '30 minutes'")}).returning('*');await audit(trx,actorId,plan,'preview_fields');return view(plan);
}
export async function readImportFieldPreview(trx:Knex.Transaction,batchId:string,actorId:string,id:string,page=1,search=''){
  await authorizeEffectiveActor(trx,actorId,permissions);if(!Number.isInteger(page)||page<1||page>10000||typeof search!=='string'||search.length>255)throw revisionError('VALIDATION_ERROR','Bộ lọc đối chiếu không hợp lệ.',400);return view(await owned(trx,batchId,actorId,id,false),page,search.trim());
}
export async function reviewImportFieldPreview(trx:Knex.Transaction,batchId:string,actorId:string,id:string,expected:unknown,keys:unknown){
  await authorizeEffectiveActor(trx,actorId,[...permissions,'import.review']);await lockTechnicalRuleCatalog(trx,'read');const batch=await batchForUpdate(trx,batchId),plan=await owned(trx,batchId,actorId,id);version(plan,expected);await unexpired(trx,plan);
  if(plan.status==='applied'||batch.status!=='ready_to_apply')throw revisionError('IMPORT_FIELD_ALREADY_APPLIED','Lô nhập hoặc bản đối chiếu đã được xử lý.');
  const selected=selectImportFields(plan.snapshot.fields,keys),edits=aggregateImportFields(selected);
  for(const edit of edits)await authorizeEffectiveActor(trx,actorId,importProductPermissions(parseImportProductEdit({...edit,version:1,source_batch_id:batchId,preview_id:plan.id,reviewed_by:actorId}),true));
  if(importSnapshotHash(await buildImportFieldSnapshot(trx,batch,'share'))!==plan.source_fingerprint)throw revisionError('IMPORT_FIELD_SOURCE_CHANGED','Nguồn Excel, liên kết hoặc dữ liệu hiện tại đã đổi. Hãy đối chiếu lại.');
  for(const patch of edits){const edit=parseImportProductEdit({...patch,version:1,source_batch_id:batchId,preview_id:plan.id,reviewed_by:actorId});assertImportProductCapacity(await loadImportProductSource(trx,edit.group_id,edit.variants.map(row=>row.variant_id),'share'),edit);}
  await unexpired(trx,plan);const [updated]=await trx('import_field_preview').where({id:plan.id,version:plan.version}).update({selected_keys:JSON.stringify(selected.map(field=>field.key)),status:'reviewed',reviewed_by:actorId,reviewed_at:trx.fn.now(),version:plan.version+1,updated_at:trx.fn.now()}).returning('*');await audit(trx,actorId,updated,'review_fields');return view(updated);
}
export interface ImportFieldApplyInput{preview_id?:string;expected_version?:number;}
export async function prepareImportFieldApply(trx:Knex.Transaction,batchId:string,actorId:string,input:ImportFieldApplyInput){
  await authorizeEffectiveActor(trx,actorId,[...permissions,'import.apply']);await lockTechnicalRuleCatalog(trx,'read');const batch=await batchForUpdate(trx,batchId);
  // A complete source is checked before the legacy creation path is allowed.
  // Matched records can never fall back to its old whole-row overwrite.
  const plan=input.preview_id?await owned(trx,batchId,actorId,input.preview_id):null;
  if(plan?.status==='applied'){if(plan.version!==Number(input.expected_version)+1)version(plan,input.expected_version);return{plan,snapshot:plan.snapshot,edits:[]as ImportProductEdit[],replayed:true};}
  const snapshot=await buildImportFieldSnapshot(trx,batch,'update');
  if(!plan){if(Object.keys(snapshot.targets.groups).length||Object.keys(snapshot.targets.variants).length)throw revisionError('IMPORT_FIELD_REVIEW_REQUIRED','Lô nhập có dữ liệu đã tồn tại. Hãy đối chiếu và duyệt các trường cần thay đổi trước khi áp dụng.');return null;}
  version(plan,input.expected_version);await unexpired(trx,plan);if(plan.status!=='reviewed'||!plan.reviewed_by)throw revisionError('IMPORT_FIELD_REVIEW_REQUIRED','Chưa duyệt lựa chọn trong bản đối chiếu.');
  if(importSnapshotHash(snapshot)!==plan.source_fingerprint)throw revisionError('IMPORT_FIELD_SOURCE_CHANGED','Dữ liệu đã đổi sau khi đối chiếu. Chưa áp dụng thay đổi nào; hãy tạo bản đối chiếu mới.');
  const edits=aggregateImportFields(selectImportFields(plan.snapshot.fields,plan.selected_keys)).map(edit=>parseImportProductEdit({...edit,version:1,source_batch_id:batchId,preview_id:plan.id,reviewed_by:plan.reviewed_by}));
  for(const edit of edits)await authorizeEffectiveActor(trx,actorId,importProductPermissions(edit,true));await authorizeEffectiveActor(trx,plan.reviewed_by,[...permissions,'import.review']);await unexpired(trx,plan);
  return{plan,snapshot,edits,replayed:false};
}
export async function finishImportFieldApply(trx:Knex.Transaction,plan:Plan,result:unknown){await unexpired(trx,plan);const[updated]=await trx('import_field_preview').where({id:plan.id,version:plan.version,status:'reviewed'}).update({status:'applied',version:plan.version+1,result:JSON.stringify(result),updated_at:trx.fn.now()}).returning('*');if(!updated)throw revisionError('IMPORT_FIELD_VERSION_CHANGED','Bản đối chiếu đã đổi trong khi áp dụng.');await audit(trx,plan.actor_id,updated,'apply_fields');await unexpired(trx,plan);}

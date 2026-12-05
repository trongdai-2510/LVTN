import type {Knex} from 'knex';
import type {ProductChildEdit} from './productChildRevisionPolicy';
import {revisionError} from './productRevisionPolicy';

type Database=Knex|Knex.Transaction;
type SourceType='product_spec'|'variant_spec'|'variant_attribute';

function sourceQuery(db:Database,groupId:string|Knex.Ref<string,Record<string,string>>,type:SourceType,sourceId:string|Knex.Raw){
  const query=type==='product_spec'
    ?db('product_spec as hs').join('spec_group as hc','hc.id','hs.spec_group_id').where('hc.product_group_id',groupId).whereNull('hc.deleted_at')
    :type==='variant_spec'
      ?db('variant_spec as hs').join('variant_spec_group as hc','hc.id','hs.variant_spec_group_id').join('product_variant as hm','hm.id','hc.product_variant_id').where('hm.product_group_id',groupId).whereNull('hc.deleted_at').whereNull('hm.deleted_at')
      :db('variant_attribute as hs').join('product_variant as hm','hm.id','hs.product_variant_id').where('hm.product_group_id',groupId).whereNull('hm.deleted_at');
  return query.where('hs.id',sourceId).whereNull('hs.deleted_at');
}

// PostgreSQL SHA-256 operates on the complete raw rows, including microseconds.
// Explicit UTC timestamp text keeps the hash independent of session TimeZone.
function rawRow(alias:string){
  const fields=['created_at','updated_at','deleted_at'];
  return `(to_jsonb(${alias}) - 'created_at' - 'updated_at' - 'deleted_at' || jsonb_build_object(${fields.map(field=>`'${field}',to_char(${alias}.${field} at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`).join(',')}))`;
}
function fingerprint(db:Database,type:SourceType){
  const rows=[`'source',${rawRow('hs')}`,...(type!=='variant_attribute'?[`'container',${rawRow('hc')}`]:[]),...(type!=='product_spec'?[`'variant',${rawRow('hm')}`]:[])];
  return db.raw(`encode(sha256(convert_to(jsonb_build_object(${rows.join(',')})::text,'UTF8')),'hex')`);
}
export function highlightSourceFingerprintQuery(db:Database,groupId:string|Knex.Ref<string,Record<string,string>>,type:SourceType,sourceId:string|Knex.Raw){
  return sourceQuery(db,groupId,type,sourceId).select({source_fingerprint:fingerprint(db,type)});
}
export async function lockHighlightSource(trx:Knex.Transaction,groupId:string,type:SourceType,sourceId:string){
  // The caller holds parent and (when present) variant locks first.
  const aliases=type==='product_spec'?['hc','hs']:type==='variant_spec'?['hm','hc','hs']:['hm','hs'];
  const row=await sourceQuery(trx,groupId,type,sourceId).select({source_fingerprint:fingerprint(trx,type)}).forShare(...aliases).first();
  if(!row)throw revisionError('PRODUCT_REVISION_SOURCE_CHANGED','Nguồn thông số nổi bật không còn trong sản phẩm này.');
  return String(row.source_fingerprint);
}
export async function assertHighlightSource(trx:Knex.Transaction,groupId:string,edit:ProductChildEdit,lock:boolean){
  if(edit.kind!=='highlight.create'||edit.values?.source_type==='manual')return;
  const type=edit.values?.source_type as SourceType,id=edit.values?.source_id;
  if(!id||typeof id!=='string')throw revisionError('PRODUCT_CHILD_REVISION_INVALID','Thiếu nguồn thông số nổi bật.',400);
  const actual=lock?await lockHighlightSource(trx,groupId,type,id):String((await highlightSourceFingerprintQuery(trx,groupId,type,id).first())?.source_fingerprint??'');
  if(!actual||edit.source_fingerprint!==actual)throw revisionError('PRODUCT_REVISION_STALE','Nguồn thông số đã thay đổi. Hãy tải lại gợi ý trước khi lưu bản sửa.');
}

/** Used in Work SQL before counts/paging; malformed stored IDs never cast. */
export function highlightSourceBlockedSql(db:Database,revisionAlias:'s'|'v'|'revision',groupAlias:'g'){
  const values=db.raw("?? -> 'child_edit' -> 'values'",[`${revisionAlias}.patch`]).toQuery();
  const type=`${values} ->> 'source_type'`,id=`${values} ->> 'source_id'`;
  const safeId=db.raw(`CASE WHEN ${id} ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' THEN (${id})::uuid END`);
  const cases=(['product_spec','variant_spec','variant_attribute'] as const).map(kind=>`WHEN '${kind}' THEN (${highlightSourceFingerprintQuery(db,db.ref(`${groupAlias}.id`),kind,safeId).toQuery()})`).join(' ');
  return db.raw(`coalesce((?? -> 'child_edit' ->> 'kind'='highlight.create' AND ${type}<>'manual' AND (?? -> 'child_edit' ->> 'source_fingerprint') IS DISTINCT FROM (CASE ${type} ${cases} END)),false)`,[`${revisionAlias}.patch`,`${revisionAlias}.patch`]);
}

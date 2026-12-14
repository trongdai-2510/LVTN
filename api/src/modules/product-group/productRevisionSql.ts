import type { Knex } from 'knex';
import { revisionFields } from './productRevisionPolicy';
import {highlightSourceBlockedSql} from './productHighlightSource';
import {productSpecificationsSql} from './productSpecifications';

type Database = Knex | Knex.Transaction;
type RevisionAlias = 's' | 'v' | 'revision';

/** Source visibility must precede pagination, counts and recipient mutations. */
export function revisionRequiresVariantReadSql(db: Database, alias: RevisionAlias) {
  const base=db.ref(`${alias}.base_snapshot`).toQuery(),patch=db.ref(`${alias}.patch`).toQuery();
  const hasVariant=(array:string)=>`exists(select 1 from jsonb_array_elements(CASE WHEN jsonb_typeof(${array})='array' THEN ${array} ELSE '[]'::jsonb END) child_row where child_row ->> 'product_variant_id' IS NOT NULL)`;
  return db.raw(`coalesce((coalesce(${base} -> 'variant','null'::jsonb) <> 'null'::jsonb OR ${patch} -> 'child_edit' ->> 'variant_id' IS NOT NULL OR (CASE WHEN jsonb_typeof(${patch} -> 'import_edit' -> 'variants')='array' THEN jsonb_array_length(${patch} -> 'import_edit' -> 'variants')>0 ELSE false END) OR (${patch} -> 'child_edit' ->> 'kind'='gallery.replace' AND (${hasVariant(`${base} -> 'rows'`)} OR ${hasVariant(`${patch} -> 'child_edit' -> 'images'`)}))),false)`);
}
export function revisionRequiresImportReadSql(db:Database,alias:RevisionAlias){return db.raw(`${db.ref(`${alias}.patch`).toQuery()} -> 'import_edit' IS NOT NULL`);}
export function restrictRevisionRead(query: Knex.QueryBuilder, db: Database, alias: RevisionAlias, canReadVariant: boolean,canReadImport=true) {
  if (!canReadVariant) query.whereNot(revisionRequiresVariantReadSql(db, alias));
  if (!canReadImport) query.whereNot(revisionRequiresImportReadSql(db,alias));
  return query;
}

/** Compare the same complete source as loadProductChildSource, in SQL so work
 * totals and due/blocked filters have the same meaning as the returned rows.
 * JSONB equality ignores object key order. Timestamp formatting matches Node's
 * Date JSON while exact_updated_at retains PostgreSQL's submillisecond CAS.
 */
export function revisionBlockedSql(db: Database, revisionAlias: RevisionAlias, groupAlias: 'g') {
  const r=db.ref(revisionAlias).toQuery(),g=db.ref(groupAlias).toQuery();
  const metadata=`(jsonb_build_object(${[...revisionFields,'review_status','publish_status','deleted_at'].filter(field=>field!=='model_code').map(field=>`'${field}',${g}."${field}"`).join(',')}) || case when ${g}.model_code is not null then jsonb_build_object('model_code',${g}.model_code) else '{}'::jsonb end)`;
  const productMetadata=`(${metadata} || case when jsonb_exists(${r}.base_snapshot,'spec_groups') then jsonb_build_object('spec_groups',${productSpecificationsSql(db,`${groupAlias}.id`)}) else '{}'::jsonb end)`;
  const iso=(column:string)=>`to_char(${column} at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`;
  const row=(alias:string,variant=false)=>`(to_jsonb(${alias}) || jsonb_build_object('created_at',${iso(`${alias}.created_at`)},'updated_at',${iso(`${alias}.updated_at`)},'deleted_at',${iso(`${alias}.deleted_at`)},'exact_updated_at',${alias}.updated_at::text${variant?`, 'technical_fact_epoch',${alias}.technical_fact_epoch::text`:''}))`;
  // The command is immutable, but malformed stored data must not cause UUID casts.
  const variantText=`${r}.patch -> 'child_edit' ->> 'variant_id'`;
  const variantId=`(CASE WHEN ${variantText} ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' THEN (${variantText})::uuid END)`;
  const scope=`${r}.base_snapshot ->> 'scope'`;
  const rows=(table:string,condition:string)=>`coalesce((select jsonb_agg(${row('child')} order by child.id) from ${table} child where ${condition} and child.deleted_at is null),'[]'::jsonb)`;
  const attributes=rows('variant_attribute',`child.product_variant_id=${variantId}`);
  const highlights=rows('product_highlight_spec',`child.product_group_id=${g}.id and child.product_variant_id is not distinct from ${variantId}`);
  const gallery=rows('product_image',`child.product_group_id=${g}.id`);
  const images=rows('product_image',`child.product_variant_id=${variantId}`);
  const current=`jsonb_build_object('version',1,'scope',${scope},'group',${metadata} || jsonb_build_object('id',${g}.id,'publication_epoch',${g}.technical_fact_epoch::text),
    'variant',(select ${row('model',true)} from product_variant model where model.id=${variantId} and model.product_group_id=${g}.id and model.deleted_at is null),
    'rows',CASE ${scope} WHEN 'attributes' THEN ${attributes} WHEN 'variant' THEN ${attributes} WHEN 'highlights' THEN ${highlights} WHEN 'gallery' THEN ${gallery} ELSE 'null'::jsonb END,
    'images',CASE WHEN ${scope}='variant' THEN ${images} ELSE '[]'::jsonb END)`;
  const importVariants=`${r}.patch -> 'import_edit' -> 'variants'`;
  const importIds=`select CASE WHEN item ->> 'variant_id' ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' THEN (item ->> 'variant_id')::uuid END from jsonb_array_elements(CASE WHEN jsonb_typeof(${importVariants})='array' THEN ${importVariants} ELSE '[]'::jsonb END) item`;
  const importCurrent=`jsonb_build_object('version',1,'scope','import_fields','group',${metadata} || jsonb_build_object('id',${g}.id,'publication_epoch',${g}.technical_fact_epoch::text),'variants',coalesce((select jsonb_agg(jsonb_build_object('variant',${row('model',true)},'rows',${rows('variant_attribute','child.product_variant_id=model.id')}) order by model.id) from product_variant model where model.id in (${importIds}) and model.product_group_id=${g}.id and model.deleted_at is null),'[]'::jsonb))`;
  return db.raw(`${r}.status='pending_review' and (${r}.base_snapshot is distinct from (CASE WHEN ${r}.patch -> 'import_edit' IS NOT NULL THEN ${importCurrent} WHEN ${r}.patch -> 'child_edit' IS NOT NULL THEN ${current} ELSE ${productMetadata} END) OR (${highlightSourceBlockedSql(db,revisionAlias,groupAlias).toQuery()}))`);
}

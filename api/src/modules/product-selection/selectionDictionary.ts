import type {Knex} from 'knex';
import type {SpecAliasRule,SpecKey} from '../technical-specs/canonicalSpecs';
import {normalizeSelectionAttributes} from './selectionAttributes';
import type {SelectionAttribute} from './selectionAttributes';
import {factFingerprint} from '../technical-specs/technicalFacts';
type Database=Knex|Knex.Transaction;
export function selectionAttributeKey(categoryId:string,key:string):`x_${string}`{return `x_${categoryId.replaceAll('-','').toLowerCase()}_${key.slice(2)}`;}

/** Added to the existing context query, keeping batch reads independent of the
 * number of variants. Older databases without selection tables remain safe. */
export async function attachSelectionDictionary(query:Knex.QueryBuilder,db:Database,categoryColumn='g.category_id'){
  if(!await db.schema.hasTable('selection_category_config'))return;
  query.select(db.raw(`(select jsonb_build_object('id',revision.id,'category_id',config.category_id,'version',revision.revision_no,'epoch',config.epoch::text,'attributes',coalesce(revision.profile->'attributes','[]'::jsonb))
    from product_category category
    join selection_category_config config on(config.category_id=category.id or config.category_id=category.parent_id)
    join selection_config_revision revision on revision.id=config.published_revision_id and revision.status='published'
    where category.id=?? and category.status='active' and category.deleted_at is null
      and (category.parent_id is null or exists(select 1 from product_category parent where parent.id=category.parent_id and parent.status='active' and parent.deleted_at is null))
    order by(config.category_id=category.id) desc limit 1) as selection_dictionary`,[categoryColumn]));
}
export function selectionDictionaryRules(value:unknown,categoryId:string):SpecAliasRule[]{
  if(!value||typeof value!=='object'||Array.isArray(value))return[];const row=value as Record<string,unknown>;
  if(typeof row.id!=='string'||typeof row.category_id!=='string'||typeof row.version!=='number')return[];
  const attributes=normalizeSelectionAttributes(row.attributes??[]);
  return attributes.flatMap(definition=>definition.aliases.map(alias=>({id:row.id as string,version:row.version as number,status:'approved' as const,alias:alias.label,key:selectionAttributeKey(row.category_id as string,definition.key)as SpecKey,scope:{category_id:categoryId,source_kind:alias.source_kind},activation_epoch:String(row.epoch??0),selection_attribute:definition})));
}
export function previewDictionaryRules(current:SpecAliasRule[],selected:{category_id:string;effective_category_id:string;revision_id:string|null;version:number;epoch:string;profile:{attributes?:SelectionAttribute[]}}):SpecAliasRule[]{
  const proposed=selectionDictionaryRules({id:selected.revision_id??'preview',category_id:selected.effective_category_id,version:selected.version,epoch:`preview:${selected.epoch}:${factFingerprint(selected.profile.attributes??[])}`,attributes:selected.profile.attributes??[]},selected.category_id);
  const meaning=(rules:SpecAliasRule[])=>rules.map(rule=>({key:rule.key,alias:rule.alias,scope:rule.scope,definition:rule.selection_attribute}));
  if(factFingerprint(meaning(current.filter(rule=>rule.selection_attribute)))===factFingerprint(meaning(proposed)))return current;
  return[...current.filter(rule=>!rule.selection_attribute),...proposed];
}

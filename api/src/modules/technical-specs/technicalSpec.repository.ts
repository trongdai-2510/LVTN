import { Injectable } from '@nestjs/common';
import type { Knex } from 'knex';
import { KnexService } from '../../db/knex.service';
import { PublicRepository } from '../public/public.repository';
import type { SpecAliasRule, SpecKey } from './canonicalSpecs';
import type { FactBinding, TechnicalReview, TechnicalSource } from './technicalFacts';
import { AppError } from '../../common/errors/app-error';
import { technicalSnapshots } from './technicalSnapshotBatch';
import {attachSelectionDictionary,selectionDictionaryRules} from '../product-selection/selectionDictionary';

export function specError(code: string, message: string, statusCode = 409) { return new AppError({ code, message, statusCode }); }
export function specId(value: unknown): string {
  if (typeof value !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)) throw specError('VALIDATION_ERROR', 'ID thông số không hợp lệ.', 400);
  return value.toLowerCase();
}
export interface TechnicalSnapshot {
  binding: FactBinding; sources: TechnicalSource[]; rules: SpecAliasRule[]; reviews: TechnicalReview[];
  is_complete: boolean; source_limit: number;
}
type Database = Knex | Knex.Transaction;
interface SourceRow { id: string; label: string; value: string; updated_at: string; container_id?: string; container_updated_at?: string }
const sourceLimit = 400;

@Injectable()
export class TechnicalSpecRepository {
  constructor(private readonly connection: KnexService) {}

  async snapshotMany(variantIds:string[],db?:Database):Promise<Map<string,TechnicalSnapshot>> {
    if(db)return technicalSnapshots(variantIds,db);
    return this.connection.db.isTransaction?technicalSnapshots(variantIds,this.connection.db):this.connection.db.transaction(trx=>technicalSnapshots(variantIds,trx),{isolationLevel:'repeatable read',readOnly:true});
  }

  /** Raw tables remain authoritative. Review history stores decisions, never a parallel catalogue. */
  async snapshot(variantId: string, db?: Database): Promise<TechnicalSnapshot> {
    if (!db) return this.connection.db.isTransaction ? this.snapshot(variantId, this.connection.db) : this.connection.db.transaction((trx) => this.snapshot(variantId, trx), { isolationLevel: 'repeatable read' });
    variantId = specId(variantId);
    const contextQuery = db('product_variant as v').join('product_group as g', 'g.id', 'v.product_group_id')
      .where('v.id', variantId).whereNull('v.deleted_at').whereNull('g.deleted_at')
      .select('v.id', 'v.product_group_id', 'v.model_code', 'g.brand_id', 'g.category_id', 'v.technical_fact_epoch as variant_epoch', 'g.technical_fact_epoch as group_epoch');
    await attachSelectionDictionary(contextQuery,db);const context=await contextQuery.first();
    if (!context) throw specError('NOT_FOUND', 'Không tìm thấy biến thể đang hoạt động trong dữ liệu nguồn.', 404);
    const publicRepository = new PublicRepository({ db } as unknown as KnexService);
    const visibleGroups = await publicRepository.publicProductGroupIds([context.product_group_id], db);
    const visibleVariants = await publicRepository.publicVariantKeys([{ product_group_id: context.product_group_id, product_variant_id: variantId }], db);
    const binding: FactBinding = {
      variant_id: variantId, group_id: context.product_group_id, model_code: context.model_code,
      brand_id: context.brand_id ?? undefined, category_id: context.category_id,
      variant_epoch: String(context.variant_epoch), group_epoch: String(context.group_epoch),
      public_eligible: visibleGroups.has(context.product_group_id) && visibleVariants.has(`${context.product_group_id}:${variantId}`)
    };
    // Cast timestamps to text so sub-millisecond source versions are not lost in JS Date conversion.
    const attributes = await db('variant_attribute as s').where({ 's.product_variant_id': variantId }).whereNull('s.deleted_at')
      .select<SourceRow[]>('s.id', 's.attribute_name as label', db.raw('left(??, 4001) as ??', ['s.attribute_value', 'value']), db.raw('??::text as ??', ['s.updated_at', 'updated_at']))
      .orderBy('s.display_order', 'asc').orderBy('s.id', 'asc').limit(sourceLimit + 1);
    const variantSpecs = await db('variant_spec as s').join('variant_spec_group as sg', 'sg.id', 's.variant_spec_group_id')
      .where({ 'sg.product_variant_id': variantId }).whereNull('s.deleted_at').whereNull('sg.deleted_at')
      .select<SourceRow[]>('s.id', 's.spec_name as label', db.raw('left(??, 4001) as ??', ['s.spec_value', 'value']), db.raw('??::text as ??', ['s.updated_at', 'updated_at']))
      .select('sg.id as container_id', db.raw('??::text as ??', ['sg.updated_at', 'container_updated_at']))
      .orderBy('s.sort_order', 'asc').orderBy('s.id', 'asc').limit(sourceLimit + 1);
    const groupSpecs = await db('product_spec as s').join('spec_group as sg', 'sg.id', 's.spec_group_id')
      .where({ 'sg.product_group_id': context.product_group_id }).whereNull('s.deleted_at').whereNull('sg.deleted_at')
      .select<SourceRow[]>('s.id', 's.spec_name as label', db.raw('left(??, 4001) as ??', ['s.spec_value', 'value']), db.raw('??::text as ??', ['s.updated_at', 'updated_at']))
      .select('sg.id as container_id', db.raw('??::text as ??', ['sg.updated_at', 'container_updated_at']))
      .orderBy('s.sort_order', 'asc').orderBy('s.id', 'asc').limit(sourceLimit + 1);
    const convert = (rows: SourceRow[], kind: TechnicalSource['kind']): TechnicalSource[] => rows.map((row) => ({ ...row, kind, variant_id: kind === 'product_spec' ? null : variantId, group_id: context.product_group_id }));
    const sources = [...convert(attributes, 'variant_attribute'), ...convert(variantSpecs, 'variant_spec'), ...convert(groupSpecs, 'product_spec')];
    const ruleSet = await this.activeRules(db, binding);
    const rules=[...ruleSet.items,...selectionDictionaryRules(context.selection_dictionary,context.category_id)];
    const reviews = await db('technical_spec_review').where({ product_variant_id: variantId }).whereIn('source_id', sources.slice(0, sourceLimit).map((source) => source.id))
      .distinctOn('source_kind', 'source_id').select('id', 'source_kind', 'source_id', 'product_variant_id', 'source_fingerprint', 'decision', 'sequence', 'reviewer_id', db.raw('??::text as ??', ['reviewed_at', 'reviewed_at']))
      .orderBy('source_kind', 'asc').orderBy('source_id', 'asc').orderBy('sequence', 'desc') as TechnicalReview[];
    return { binding, sources: sources.slice(0, sourceLimit), rules:rules.slice(0,1000), reviews, is_complete: sources.length <= sourceLimit && ruleSet.is_complete&&rules.length<=1000, source_limit: sourceLimit };
  }

  async activeRules(db: Database = this.connection.db, scope?: FactBinding): Promise<{ items: SpecAliasRule[]; is_complete: boolean }> {
    const query = db('technical_spec_alias_rule').where({ status: 'approved', is_active: true });
    if (scope) query.whereRaw("(scope->>'brand_id' IS NULL OR scope->>'brand_id' = ?)", [scope.brand_id ?? null])
      .whereRaw("(scope->>'category_id' IS NULL OR scope->>'category_id' = ?)", [scope.category_id ?? null]);
    const rows = await query.orderBy('id', 'asc').select('id', 'version', 'alias', 'canonical_key', 'unit', 'scope', 'activation_epoch').limit(1001);
    return { is_complete: rows.length <= 1000, items: rows.slice(0, 1000).map((row) => ({ id: row.id, version: row.version, alias: row.alias, key: row.canonical_key as SpecKey, unit: row.unit ?? undefined, scope: row.scope, status: 'approved', activation_epoch: String(row.activation_epoch) })) };
  }
}

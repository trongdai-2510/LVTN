import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { KnexService } from '../../db/knex.service';
import { canonicalSpecKeys, isGenericPowerLabel, normalizeSpecLabel, parseCanonicalSpec, unitMatchesSpec, type SpecAliasRule, type SpecKey, type SpecScope } from './canonicalSpecs';
import { buildTechnicalFacts, factFingerprint, type SpecSourceKind, type TechnicalFact } from './technicalFacts';
import { technicalActor } from './technicalSpec.policy';
import { TechnicalSpecRepository, specError, specId, type TechnicalSnapshot } from './technicalSpec.repository';
import type { Knex } from 'knex';
import {lockTechnicalRuleCatalog} from './technicalRuleLock';
import {lockEffectiveActors} from '../../common/permissions/effective-access';

export interface CreateSpecRule {
  source_kind: SpecSourceKind; source_id: string; key: SpecKey; unit?: string;
  scope_kind: 'category' | 'brand' | 'brand_category'; family_id?: string;
}
export interface DecideSpecRule {
  decision: 'approved' | 'rejected'; source_kind: SpecSourceKind; source_id: string;
  expected_review_key: string; reason?: string;
}
@Injectable()
export class TechnicalSpecRuleService {
  constructor(private readonly connection: KnexService, private readonly repository: TechnicalSpecRepository) {}

  async list(variantId: string, actorId: string) {
    await technicalActor(this.connection.db, actorId);
    const snapshot = await this.repository.snapshot(specId(variantId));
    const rows = await this.connection.db('technical_spec_alias_rule as r').join('admin_user as a', 'a.id', 'r.created_by')
      .whereRaw("(r.scope->>'brand_id' IS NULL OR r.scope->>'brand_id' = ?)", [snapshot.binding.brand_id ?? null])
      .whereRaw("(r.scope->>'category_id' IS NULL OR r.scope->>'category_id' = ?)", [snapshot.binding.category_id ?? null])
      .select('r.*', 'a.display_name as author_name').orderBy('r.created_at', 'desc').orderBy('r.version', 'desc').limit(50);
    await technicalActor(this.connection.db, actorId);
    return { items: rows, scope_options: snapshot.binding.brand_id ? ['brand_category', 'category', 'brand'] : ['category'] };
  }

  private async interpret(db: Knex | Knex.Transaction, snapshot: TechnicalSnapshot, rule: { id: string; family_id: string; version: number; alias: string; canonical_key: SpecKey; unit: string | null; scope: SpecScope; activation_epoch: string }, fact: TechnicalFact) {
    const proposal: SpecAliasRule = { id: rule.id, version: rule.version, alias: rule.alias, key: rule.canonical_key, unit: rule.unit ?? undefined, scope: rule.scope, status: 'approved', activation_epoch: String(rule.activation_epoch) };
    const familyIds = new Set((await db('technical_spec_alias_rule').where({ family_id: rule.family_id }).select('id')).map((row) => row.id));
    return parseCanonicalSpec(fact.parsed.raw, { brand_id: snapshot.binding.brand_id, category_id: snapshot.binding.category_id, source_kind: fact.source.kind }, [...snapshot.rules.filter((row) => !familyIds.has(row.id)), proposal]);
  }

  async preview(variantId: string, ruleId: string, actorId: string, sourceKind: SpecSourceKind, sourceId: string) {
    variantId = specId(variantId); ruleId = specId(ruleId); sourceId = specId(sourceId);
    await technicalActor(this.connection.db, actorId);
    const rule = await this.connection.db('technical_spec_alias_rule').where({ id: ruleId }).first();
    if (!rule) throw specError('NOT_FOUND', 'Không tìm thấy quy tắc cần đối chiếu.', 404);
    const snapshot = await this.repository.snapshot(variantId);
    const fact = buildTechnicalFacts(snapshot.binding, snapshot.sources, snapshot.rules, snapshot.reviews).find((item) => item.source.id === sourceId && item.source.kind === sourceKind);
    if (!fact) throw specError('NOT_FOUND', 'Nguồn mẫu không thuộc biến thể đang xem.', 404);
    const interpreted = await this.interpret(this.connection.db, snapshot, rule, fact);
    await technicalActor(this.connection.db, actorId);
    return { rule_id: rule.id as string, rule_version: rule.version as number, source: fact.source, interpreted, expected_review_key: fact.review_key, is_complete: snapshot.is_complete };
  }

  async create(variantId: string, actorId: string, input: CreateSpecRule) {
    if (!input || typeof input !== 'object' || Array.isArray(input) || (input.unit != null && typeof input.unit !== 'string')) throw specError('VALIDATION_ERROR', 'Nội dung quy tắc không hợp lệ.', 400);
    actorId = specId(actorId);
    variantId = specId(variantId); const sourceId = specId(input.source_id);
    const unit = input.unit?.trim() || undefined;
    if (!canonicalSpecKeys.includes(input.key) || !['category', 'brand', 'brand_category'].includes(input.scope_kind) || !['variant_attribute', 'variant_spec', 'product_spec'].includes(input.source_kind) || (unit !== undefined && !unitMatchesSpec(input.key, unit))) throw specError('VALIDATION_ERROR', 'Trường chuẩn, đơn vị hoặc phạm vi quy tắc không hợp lệ.', 400);
    const familyId = input.family_id ? specId(input.family_id) : randomUUID();
    return this.connection.db.transaction(async (trx) => {
      await technicalActor(trx, actorId, true);
      await lockTechnicalRuleCatalog(trx,'write');
      await trx.raw('SELECT pg_advisory_xact_lock(hashtext(?))', [`technical-rule-family:${familyId}`]);
      const snapshot = await this.repository.snapshot(variantId, trx);
      const source = snapshot.sources.find((row) => row.id === sourceId && row.kind === input.source_kind);
      if (!source) throw specError('NOT_FOUND', 'Nguồn mẫu không thuộc biến thể đang xem.', 404);
      if (!source.label.trim() || source.label.length > 512) throw specError('VALIDATION_ERROR', 'Nhãn nguồn trống hoặc quá dài.', 400);
      const builtin = parseCanonicalSpec({ label: source.label, value: source.value });
      if (builtin.key && builtin.key !== input.key && !(isGenericPowerLabel(source.label) && ['active_power', 'apparent_power'].includes(input.key))) throw specError('SPEC_RULE_STANDARD_MEANING', 'Không thể đổi nghĩa một nhãn kỹ thuật chuẩn sang đại lượng khác.', 400);
      if (input.scope_kind !== 'category' && !snapshot.binding.brand_id) throw specError('SPEC_RULE_SCOPE_MISSING', 'Biến thể chưa có hãng để giới hạn phạm vi; hãy chọn danh mục.', 400);
      const scope: SpecScope = { source_kind: source.kind,
        ...(input.scope_kind !== 'brand' ? { category_id: snapshot.binding.category_id } : {}),
        ...(input.scope_kind !== 'category' ? { brand_id: snapshot.binding.brand_id } : {}) };
      const previous = await trx('technical_spec_alias_rule').where({ family_id: familyId }).orderBy('version', 'desc').first();
      if (input.family_id && !previous) throw specError('NOT_FOUND', 'Không tìm thấy nhóm phiên bản quy tắc.', 404);
      if (previous && (normalizeSpecLabel(previous.alias) !== normalizeSpecLabel(source.label) || factFingerprint(previous.scope) !== factFingerprint(scope))) throw specError('SPEC_RULE_FAMILY_MISMATCH', 'Đổi nhãn hoặc phạm vi cần đề xuất một quy tắc riêng.', 400);
      await trx.raw('SELECT pg_advisory_xact_lock(hashtext(?))', [`technical-rule-draft:${actorId}:${factFingerprint({ alias: source.label, key: input.key, unit: unit ?? null, scope, family_id: input.family_id ?? null })}`]);
      const duplicates = trx('technical_spec_alias_rule').where({ alias: source.label, canonical_key: input.key, unit: unit ?? null, created_by: actorId, status: 'draft' }).whereRaw('scope = ?::jsonb', [JSON.stringify(scope)]);
      if (input.family_id) duplicates.where({ family_id: familyId });
      const duplicate = await duplicates.orderBy('created_at', 'desc').first();
      if (duplicate) return { rule: duplicate, replayed: true };
      const [row] = await trx('technical_spec_alias_rule').insert({ id: randomUUID(), family_id: familyId, version: previous ? previous.version + 1 : 1,
        alias: source.label, canonical_key: input.key, unit: unit ?? null, scope, created_by: actorId }).returning('*');
      await trx('audit_log').insert({ entity_type: 'technical_spec_alias_rule', entity_id: row.id, actor_id: actorId, action: 'create', new_value: JSON.stringify({ family_id: familyId, version: row.version, alias: row.alias, canonical_key: row.canonical_key, unit: row.unit, scope, sample: { variant_id: variantId, source_kind: source.kind, source_id: source.id } }), changed_fields: ['alias', 'canonical_key', 'unit', 'scope'] });
      return { rule: row, replayed: false };
    });
  }

  async decide(variantId: string, ruleId: string, actorId: string, input: DecideSpecRule) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw specError('VALIDATION_ERROR', 'Thiếu quyết định duyệt quy tắc.', 400);
    actorId = specId(actorId);
    variantId = specId(variantId); ruleId = specId(ruleId); const sourceId = specId(input.source_id);
    if (!['approved', 'rejected'].includes(input.decision) || !/^[a-f0-9]{64}$/.test(input.expected_review_key) || (input.reason != null && (typeof input.reason !== 'string' || input.reason.length > 2000)) || (input.decision === 'rejected' && !input.reason?.trim())) throw specError('VALIDATION_ERROR', 'Quyết định hoặc lý do duyệt quy tắc không hợp lệ.', 400);
    return this.connection.db.transaction(async (trx) => {
      // Discover the author without locking business rows, then lock ALL actor
      // roles/accounts before the catalog. Author grants are still required
      // only for approval; rejection and replay retain their existing policy.
      const authorHint=await trx('technical_spec_alias_rule').where({id:ruleId}).first('created_by');
      await lockEffectiveActors(trx,[actorId,...(authorHint?[authorHint.created_by]:[])]);
      await technicalActor(trx, actorId, true, 'spec_alias.review');
      if(!authorHint)throw specError('NOT_FOUND','Không tìm thấy phiên bản quy tắc.',404);
      await lockTechnicalRuleCatalog(trx,'write');
      const initial = await trx('technical_spec_alias_rule').where({ id: ruleId }).first();
      if (!initial) throw specError('NOT_FOUND', 'Không tìm thấy phiên bản quy tắc.', 404);
      await trx.raw('SELECT pg_advisory_xact_lock(hashtext(?))', [`technical-rule-family:${initial.family_id}`]);
      const rule = await trx('technical_spec_alias_rule').where({ id: ruleId }).forUpdate().first();
      if(rule.created_by!==authorHint.created_by)throw specError('ACCESS_CHANGED','Tác giả quy tắc vừa thay đổi; hãy tải lại.');
      if (rule.status === input.decision) {
        if (rule.review_reason !== (input.reason?.trim() || null)) throw specError('SPEC_RULE_ALREADY_DECIDED', 'Lý do của phiên bản đã xử lý là bất biến.');
        return { rule, replayed: true };
      }
      if (rule.status !== 'draft') throw specError('SPEC_RULE_ALREADY_DECIDED', 'Phiên bản này đã được duyệt hoặc từ chối. Hãy tạo phiên bản mới.');
      const snapshot = await this.repository.snapshot(variantId, trx);
      const fact = buildTechnicalFacts(snapshot.binding, snapshot.sources, snapshot.rules, snapshot.reviews).find((item) => item.source.id === sourceId && item.source.kind === input.source_kind);
      if (!fact) throw specError('NOT_FOUND', 'Không tìm thấy nguồn mẫu trong biến thể đang xem.', 404);
      if (fact.review_key !== input.expected_review_key) throw specError('SPEC_RULE_SAMPLE_STALE', 'Nguồn mẫu đã thay đổi. Hãy đọc lại bản đối chiếu trước khi duyệt.');
      const parsed = await this.interpret(trx, snapshot, rule, fact);
      if (input.decision === 'approved') {
        await technicalActor(trx, rule.created_by, true);
        if (!snapshot.is_complete || parsed.status !== 'candidate' || parsed.rule_id !== rule.id) throw specError('SPEC_RULE_SAMPLE_UNRESOLVED', 'Quy tắc chưa diễn giải được nguồn mẫu hoặc đang xung đột. Không thể duyệt.');
        await trx('technical_spec_alias_rule').where({ family_id: rule.family_id, status: 'approved', is_active: true }).whereNot({ id: ruleId }).update({ is_active: false });
      }
      const [updated] = await trx('technical_spec_alias_rule').where({ id: ruleId }).update({ status: input.decision, is_active: input.decision === 'approved', reviewed_by: actorId, review_reason: input.reason?.trim() || null, reviewed_at: trx.fn.now() }).returning('*');
      await trx('audit_log').insert({ entity_type: 'technical_spec_alias_rule', entity_id: ruleId, actor_id: actorId, action: 'update', old_value: JSON.stringify({ status: rule.status, is_active: rule.is_active }), new_value: JSON.stringify({ status: updated.status, is_active: updated.is_active, activation_epoch: updated.activation_epoch, sample: { variant_id: variantId, source_kind: fact.source.kind, source_id: fact.source.id, source_fingerprint: fact.source_fingerprint, parsed } }), changed_fields: ['status', 'is_active'] });
      return { rule: updated, replayed: false };
    });
  }

  async setActive(ruleId: string, actorId: string, active: boolean, expectedEpoch: string) {
    ruleId = specId(ruleId);
    actorId = specId(actorId);
    if (typeof active !== 'boolean' || typeof expectedEpoch !== 'string' || !/^\d{1,19}$/.test(expectedEpoch)) throw specError('VALIDATION_ERROR', 'Trạng thái hoặc phiên bản kích hoạt không hợp lệ.', 400);
    return this.connection.db.transaction(async (trx) => {
      await technicalActor(trx, actorId, true, 'spec_alias.review');
      await lockTechnicalRuleCatalog(trx,'write');
      const initial = await trx('technical_spec_alias_rule').where({ id: ruleId }).first();
      if (!initial) throw specError('NOT_FOUND', 'Không tìm thấy quy tắc.', 404);
      await trx.raw('SELECT pg_advisory_xact_lock(hashtext(?))', [`technical-rule-family:${initial.family_id}`]);
      const rule = await trx('technical_spec_alias_rule').where({ id: ruleId }).forUpdate().first();
      if (rule.status !== 'approved') throw specError('SPEC_RULE_NOT_APPROVED', 'Chỉ bật hoặc tắt quy tắc đã được duyệt.');
      if (String(rule.activation_epoch) !== expectedEpoch) throw specError('SPEC_RULE_VERSION_CONFLICT', 'Quy tắc đã thay đổi. Hãy tải lại trước khi cập nhật.');
      if (rule.is_active === active) return { rule, replayed: true };
      if (active) await trx('technical_spec_alias_rule').where({ family_id: rule.family_id, status: 'approved', is_active: true }).whereNot({ id: ruleId }).update({ is_active: false });
      const [updated] = await trx('technical_spec_alias_rule').where({ id: ruleId }).update({ is_active: active }).returning('*');
      await trx('audit_log').insert({ entity_type: 'technical_spec_alias_rule', entity_id: ruleId, actor_id: actorId, action: 'update', old_value: JSON.stringify({ is_active: rule.is_active, activation_epoch: rule.activation_epoch }), new_value: JSON.stringify({ is_active: active, activation_epoch: updated.activation_epoch }), changed_fields: ['is_active'] });
      return { rule: updated, replayed: false };
    });
  }
}

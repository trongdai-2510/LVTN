import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { KnexService } from '../../db/knex.service';
import { buildTechnicalFacts, factFingerprint, type SpecSourceKind } from './technicalFacts';
import { technicalActor } from './technicalSpec.policy';
import { TechnicalSpecRepository, specError, specId } from './technicalSpec.repository';

export interface TechnicalReviewInput {
  source_kind: SpecSourceKind; source_id: string; expected_review_key: string;
  decision: 'verified' | 'rejected'; request_key: string; reason?: string;
}
@Injectable()
export class TechnicalSpecService {
  constructor(private readonly connection: KnexService, private readonly repository: TechnicalSpecRepository) {}

  async read(variantId: string, actorId: string) {
    await technicalActor(this.connection.db, actorId);
    const snapshot = await this.repository.snapshot(specId(variantId));
    const facts = buildTechnicalFacts(snapshot.binding, snapshot.sources, snapshot.rules, snapshot.reviews);
    await technicalActor(this.connection.db, actorId);
    return { variant_id: snapshot.binding.variant_id, product_group_id: snapshot.binding.group_id, model_code: snapshot.binding.model_code,
      is_complete: snapshot.is_complete, source_limit: snapshot.source_limit, public_eligible: snapshot.binding.public_eligible,
      facts, has_verified_sources: snapshot.is_complete && snapshot.binding.public_eligible && facts.some((fact) => fact.status === 'verified') };
  }

  async review(variantId: string, actorId: string, input: TechnicalReviewInput) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw specError('VALIDATION_ERROR', 'Thiếu nội dung xác minh nguồn.', 400);
    variantId = specId(variantId);
    actorId = specId(actorId);
    const sourceId = specId(input.source_id); const requestKey = specId(input.request_key);
    if (!['variant_attribute', 'variant_spec', 'product_spec'].includes(input.source_kind) || !['verified', 'rejected'].includes(input.decision) || !/^[a-f0-9]{64}$/.test(input.expected_review_key) || (input.reason !== undefined && (typeof input.reason !== 'string' || input.reason.length > 2000)) || (input.decision === 'rejected' && !input.reason?.trim())) throw specError('VALIDATION_ERROR', 'Nguồn, phiên bản hoặc lý do xác minh không hợp lệ.', 400);
    const reason = input.reason?.trim() || null;
    return this.connection.db.transaction(async (trx) => {
      await technicalActor(trx, actorId, true, 'technical_spec.verify');
      await trx.raw('SELECT pg_advisory_xact_lock(hashtext(?))', [`technical-review-request:${actorId}:${requestKey}`]);
      const existing = await trx('technical_spec_review').where({ reviewer_id: actorId, request_key: requestKey }).first();
      if (existing) {
        const previous = await trx('technical_spec_review').where({ product_variant_id: existing.product_variant_id, source_kind: existing.source_kind, source_id: existing.source_id }).where('sequence', '<', existing.sequence).orderBy('sequence', 'desc').first('id');
        const originalKey = factFingerprint({ source_fingerprint: existing.source_fingerprint, review_id: previous?.id ?? null });
        if (existing.product_variant_id !== variantId || existing.source_kind !== input.source_kind || existing.source_id !== sourceId || existing.decision !== input.decision || existing.reason !== reason || originalKey !== input.expected_review_key) throw specError('SPEC_IDEMPOTENCY_CONFLICT', 'Mã xác nhận đã được dùng cho nội dung khác.');
        return { id: existing.id as string, decision: existing.decision as string, replayed: true };
      }
      // Review history is serialized independently of product writers. It never mutates raw specs.
      // Any concurrent source edit invalidates this immutable fingerprint on subsequent reads.
      await trx.raw('SELECT pg_advisory_xact_lock(hashtext(?))', [`technical-review-source:${variantId}:${input.source_kind}:${sourceId}`]);
      const snapshot = await this.repository.snapshot(variantId, trx);
      const fact = buildTechnicalFacts(snapshot.binding, snapshot.sources, snapshot.rules, snapshot.reviews).find((item) => item.source.kind === input.source_kind && item.source.id === sourceId);
      if (!fact) throw specError('NOT_FOUND', 'Nguồn không thuộc biến thể hoặc nhóm đang xem.', 404);
      if (fact.review_key !== input.expected_review_key) throw specError('SPEC_REVIEW_STALE', 'Nguồn hoặc kết quả duyệt đã thay đổi. Hãy đọc lại trước khi xác nhận.');
      if (input.decision === 'verified' && (!snapshot.is_complete || fact.parsed.status !== 'candidate')) throw specError('SPEC_NOT_VERIFIABLE', 'Nguồn chưa rõ nghĩa, đơn vị hoặc ngữ cảnh; không thể gắn dấu xác minh.');
      const id = randomUUID();
      await trx('technical_spec_review').insert({ id, product_variant_id: variantId, source_kind: input.source_kind, source_id: sourceId,
        source_fingerprint: fact.source_fingerprint, parsed_snapshot: fact.parsed, decision: input.decision, reason, reviewer_id: actorId, request_key: requestKey });
      await trx('audit_log').insert({ entity_type: 'technical_spec_review', entity_id: id, actor_id: actorId, action: 'create', new_value: JSON.stringify({ product_variant_id: variantId, source_kind: input.source_kind, source_id: sourceId, source_fingerprint: fact.source_fingerprint, decision: input.decision, reason }), changed_fields: ['decision'] });
      await technicalActor(trx, actorId, true, 'technical_spec.verify');
      return { id, decision: input.decision, replayed: false };
    });
  }
}

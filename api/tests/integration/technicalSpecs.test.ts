import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { randomUUID } from 'node:crypto';
import type { Knex } from 'knex';
import { KnexService } from '../../src/db/knex.service';
import { PublicRepository } from '../../src/modules/public/public.repository';
import { TechnicalSpecRepository } from '../../src/modules/technical-specs/technicalSpec.repository';
import { buildTechnicalFacts } from '../../src/modules/technical-specs/technicalFacts';
import { TechnicalSpecService } from '../../src/modules/technical-specs/technicalSpec.service';
import { TechnicalSpecRuleService } from '../../src/modules/technical-specs/technicalSpecRule.service';

async function reviewFixture(trx: Knex | Knex.Transaction, groupId: string) {
  const editorId = randomUUID(); const reviewerId = randomUUID(); const roleId = randomUUID();
  const superRole = await trx('admin_role').where({ code: 'super_admin', status: 'active' }).whereNull('deleted_at').first('id'); assert.ok(superRole);
  await trx('admin_role').insert({ id: roleId, code: `qa_tech_${roleId.slice(0, 8)}`, name: 'QA technical dynamic role', status: 'active' });
  const permissions = await trx('admin_permission').whereIn('code', ['product_group.read', 'product_variant.read', 'product_variant.update']).select('id');
  await trx('admin_role_permission').insert(permissions.map((row) => ({ admin_role_id: roleId, admin_permission_id: row.id })));
  await trx('admin_user').insert([editorId, reviewerId].map((id) => ({ id, email: `${id}@qa.invalid`, display_name: 'QA technical reviewer', password_hash: 'not-a-login-hash', status: 'active' })));
  await trx('admin_user_role').insert([{ admin_user_id: editorId, admin_role_id: roleId }, { admin_user_id: reviewerId, admin_role_id: superRole.id }]);
  const original = await trx('product_variant').first(); assert.ok(original);
  const variantId = randomUUID(); const sourceId = randomUUID();
  await trx('product_variant').insert({ ...original, id: variantId, product_group_id: groupId, sku: `QA-REVIEW-${variantId}`, external_code: `QA-REVIEW-${variantId}`, model_code: `QA-REVIEW-${variantId}`, technical_fact_epoch: 0 });
  await trx('variant_attribute').insert({ id: sourceId, product_variant_id: variantId, attribute_name: 'PF', attribute_value: '0.95', display_order: 0 });
  const bound = { db: trx } as unknown as KnexService;
  const repository = new TechnicalSpecRepository(bound);
  return { editorId, reviewerId, roleId, variantId, sourceId, service: new TechnicalSpecService(bound, repository), rules: new TechnicalSpecRuleService(bound, repository) };
}

test('technical SQL epochs invalidate source lifecycle without treating page views as spec changes', async (suite) => {
  assert.match(process.env.DATABASE_NAME ?? '', /_qa_nia_\d{13}$/);
  assert.equal(process.env.AI_PROVIDER, 'openai'); assert.equal(process.env.AI_LIVE_REQUESTS_ENABLED, 'true');
  const db: Knex = require('knex')({ client: 'pg', connection: { host: process.env.DATABASE_HOST, port: Number(process.env.DATABASE_PORT), database: process.env.DATABASE_NAME, user: process.env.DATABASE_USER, password: process.env.DATABASE_PASSWORD } });
  class ExpectedRollback extends Error {}
  try {
    assert.equal((await db.raw('select current_database() as name')).rows[0].name, process.env.DATABASE_NAME);
    assert.equal(await db.schema.hasTable('technical_spec_review'), true);
    await assert.rejects(db.transaction(async (trx) => {
      const group = await trx('product_group').whereNull('deleted_at').first();
      assert.ok(group);
      const groupId = randomUUID();
      await trx('product_group').insert({ ...group, id: groupId, slug: `qa-technical-epoch-${groupId}`, name: 'QA technical epochs', technical_fact_epoch: 0 });
      await suite.test('view count and editorial wording do not invalidate physical facts', async () => {
        await trx('product_group').where({ id: groupId }).update({ view_count: trx.raw('view_count + 1'), name: 'QA changed wording' });
        assert.equal((await trx('product_group').where({ id: groupId }).first()).technical_fact_epoch, '0');
      });
      await suite.test('unpublish then restore is two lifecycle changes even if the final state matches the old one', async () => {
        const original = (await trx('product_group').where({ id: groupId }).first()).publish_status;
        const opposite = original === 'published' ? 'unpublished' : 'published';
        await trx('product_group').where({ id: groupId }).update({ publish_status: opposite });
        await trx('product_group').where({ id: groupId }).update({ publish_status: original });
        assert.equal((await trx('product_group').where({ id: groupId }).first()).technical_fact_epoch, '2');
      });
      await suite.test('a caller cannot reset the lifecycle epoch while changing data', async () => {
        await trx('product_group').where({ id: groupId }).update({ technical_fact_epoch: 0 });
        assert.equal((await trx('product_group').where({ id: groupId }).first()).technical_fact_epoch, '2');
      });
      await suite.test('source adapter reads real variant attributes, keeps microsecond versions and uses the latest review sequence', async () => {
        const rawVariant = await trx('product_variant').first(); assert.ok(rawVariant);
        const variantId = randomUUID();
        await trx('product_variant').insert({ ...rawVariant, id: variantId, product_group_id: groupId, sku: `QA-SPEC-${variantId}`, external_code: `QA-SPEC-${variantId}`, model_code: `QA-SPEC-${variantId}`, technical_fact_epoch: 0 });
        const sourceId = randomUUID();
        await trx('variant_attribute').insert({ id: sourceId, product_variant_id: variantId, attribute_name: 'Công suất', attribute_value: '100 W', display_order: 0 });
        const repository = new TechnicalSpecRepository({ db: trx } as unknown as KnexService);
        const initial = await repository.snapshot(variantId, trx);
        const candidate = buildTechnicalFacts(initial.binding, initial.sources, initial.rules, initial.reviews).find((fact) => fact.source.id === sourceId)!;
        assert.ok(candidate); assert.equal(candidate.status, 'candidate');
        assert.match(candidate.source.updated_at, /\+\d{2}(?::\d{2})?$/);
        const reviewer = await trx('admin_user').first('id'); assert.ok(reviewer);
        const reviewId = randomUUID();
        const baseReview = { product_variant_id: variantId, source_kind: 'variant_attribute', source_id: sourceId, source_fingerprint: candidate.source_fingerprint, parsed_snapshot: candidate.parsed, reviewer_id: reviewer.id };
        await trx('technical_spec_review').insert({ ...baseReview, id: reviewId, request_key: randomUUID(), decision: 'verified' });
        let snapshot = await repository.snapshot(variantId, trx);
        assert.equal(buildTechnicalFacts(snapshot.binding, snapshot.sources, snapshot.rules, snapshot.reviews).find((fact) => fact.source.id === sourceId)?.status, 'verified');
        await trx('technical_spec_review').insert({ ...baseReview, request_key: randomUUID(), decision: 'rejected', reason: 'QA review correction' });
        snapshot = await repository.snapshot(variantId, trx);
        assert.equal(snapshot.reviews.filter((review) => review.source_id === sourceId).length, 1);
        assert.equal(buildTechnicalFacts(snapshot.binding, snapshot.sources, snapshot.rules, snapshot.reviews).find((fact) => fact.source.id === sourceId)?.status, 'rejected');
        await trx('variant_attribute').where({ id: sourceId }).update({ attribute_value: '150 W' });
        snapshot = await repository.snapshot(variantId, trx);
        assert.equal(buildTechnicalFacts(snapshot.binding, snapshot.sources, snapshot.rules, snapshot.reviews).find((fact) => fact.source.id === sourceId)?.status, 'stale');
        await assert.rejects(trx.transaction((savepoint) => savepoint('technical_spec_review').where({ id: reviewId }).update({ decision: 'rejected' })), /immutable/);
        const publicRepository = new PublicRepository({ db: trx } as unknown as KnexService);
        assert.equal(initial.binding.public_eligible, (await publicRepository.publicProductGroupIds([groupId], trx)).has(groupId) && (await publicRepository.publicVariantKeys([{ product_group_id: groupId, product_variant_id: variantId }], trx)).has(`${groupId}:${variantId}`));
      });
      await suite.test('technical review uses effective roles, stale keys and idempotent audited decisions without modifying raw specs', async () => {
        const { editorId, reviewerId, variantId, sourceId, service } = await reviewFixture(trx, groupId);
        const before = (await service.read(variantId, editorId)).facts.find((fact) => fact.source.id === sourceId)!;
        const input = { source_kind: 'variant_attribute' as const, source_id: sourceId, expected_review_key: before.review_key, decision: 'verified' as const, request_key: randomUUID() };
        await assert.rejects(service.review(variantId, editorId, input), { code: 'AUTH_FORBIDDEN' });
        await assert.rejects(service.review(variantId, reviewerId, { ...input, source_id: randomUUID() }), { code: 'NOT_FOUND' });
        const saved = await service.review(variantId, reviewerId, input);
        assert.equal(saved.replayed, false);
        assert.equal((await service.review(variantId.toUpperCase(), reviewerId.toUpperCase(), { ...input, source_id: sourceId.toUpperCase(), request_key: input.request_key.toUpperCase() })).replayed, true);
        assert.equal(Number((await trx('technical_spec_review').where({ id: saved.id }).count('* as total').first())!.total), 1);
        assert.equal(Number((await trx('audit_log').where({ entity_type: 'technical_spec_review', entity_id: saved.id }).count('* as total').first())!.total), 1);
        assert.equal((await service.read(variantId, editorId)).facts.find((fact) => fact.source.id === sourceId)?.status, 'verified');
        await assert.rejects(service.review(variantId, reviewerId, { ...input, decision: 'rejected', reason: 'Changed replay' }), { code: 'SPEC_IDEMPOTENCY_CONFLICT' });
        await trx('variant_attribute').where({ id: sourceId }).update({ attribute_value: '0.9' });
        await assert.rejects(service.review(variantId, reviewerId, { ...input, request_key: randomUUID() }), { code: 'SPEC_REVIEW_STALE' });
        const changed = (await service.read(variantId, editorId)).facts.find((fact) => fact.source.id === sourceId)!;
        await trx('admin_user').where({ id: reviewerId }).update({ status: 'locked' });
        await assert.rejects(service.review(variantId, reviewerId, { ...input, request_key: randomUUID(), expected_review_key: changed.review_key }), { code: 'AUTH_FORBIDDEN' });
        await trx('admin_user').where({ id: reviewerId }).update({ status: 'active' });
        await trx('variant_attribute').where({ id: sourceId }).update({ attribute_name: 'Thông số' });
        const unknown = (await service.read(variantId, editorId)).facts.find((fact) => fact.source.id === sourceId)!;
        await assert.rejects(service.review(variantId, reviewerId, { ...input, request_key: randomUUID(), expected_review_key: unknown.review_key }), { code: 'SPEC_NOT_VERIFIABLE' });
        assert.equal((await trx('variant_attribute').where({ id: sourceId }).first()).attribute_value, '0.9');
      });
      await suite.test('scoped alias proposals require review; activation and version changes invalidate old verifications', async () => {
        const { editorId, reviewerId, variantId, sourceId, service, rules } = await reviewFixture(trx, groupId);
        await assert.rejects(rules.create(variantId, editorId, { source_kind: 'variant_attribute', source_id: sourceId, key: 'active_power', unit: 'W', scope_kind: 'category' }), { code: 'SPEC_RULE_STANDARD_MEANING' });
        await trx('variant_attribute').where({ id: sourceId }).update({ attribute_name: 'Thông số', attribute_value: '100' });
        const proposal = { source_kind: 'variant_attribute' as const, source_id: sourceId, key: 'active_power' as const, unit: 'W', scope_kind: 'category' as const };
        const first = await rules.create(variantId, editorId, proposal);
        assert.equal(first.rule.status, 'draft');
        assert.equal((await rules.create(variantId, editorId, proposal)).rule.id, first.rule.id);
        let fact = (await service.read(variantId, editorId)).facts.find((row) => row.source.id === sourceId)!;
        assert.equal(fact.parsed.status, 'unknown');
        const preview = await rules.preview(variantId, first.rule.id, editorId, 'variant_attribute', sourceId);
        assert.equal(preview.expected_review_key, fact.review_key);
        assert.equal(preview.interpreted.status, 'candidate');
        assert.equal(preview.interpreted.quantity?.min, 100);
        assert.equal((await service.read(variantId, editorId)).facts.find((row) => row.source.id === sourceId)?.parsed.status, 'unknown');
        await assert.rejects(rules.preview(variantId, first.rule.id, editorId, 'variant_attribute', randomUUID()), { code: 'NOT_FOUND' });
        const decision = { decision: 'approved' as const, source_kind: proposal.source_kind, source_id: sourceId, expected_review_key: fact.review_key };
        await assert.rejects(rules.decide(variantId, first.rule.id, editorId, decision), { code: 'AUTH_FORBIDDEN' });
        const approved = (await rules.decide(variantId, first.rule.id, reviewerId, decision)).rule;
        assert.equal(approved.status, 'approved'); assert.equal(approved.activation_epoch, '1');
        fact = (await service.read(variantId, editorId)).facts.find((row) => row.source.id === sourceId)!;
        assert.equal(fact.parsed.quantity?.min, 100); assert.equal(fact.status, 'candidate');
        await service.review(variantId, reviewerId, { source_kind: proposal.source_kind, source_id: sourceId, expected_review_key: fact.review_key, decision: 'verified', request_key: randomUUID() });
        assert.equal((await service.read(variantId, editorId)).facts.find((row) => row.source.id === sourceId)?.status, 'verified');
        const disabled = (await rules.setActive(first.rule.id, reviewerId, false, '1')).rule;
        assert.equal(disabled.activation_epoch, '2');
        await assert.rejects(rules.setActive(first.rule.id, reviewerId, true, '1'), { code: 'SPEC_RULE_VERSION_CONFLICT' });
        await rules.setActive(first.rule.id, reviewerId, true, '2');
        assert.equal((await service.read(variantId, editorId)).facts.find((row) => row.source.id === sourceId)?.status, 'stale');
        const second = (await rules.create(variantId, editorId, { ...proposal, family_id: first.rule.family_id, unit: 'kW' })).rule;
        assert.equal(second.version, 2);
        fact = (await service.read(variantId, editorId)).facts.find((row) => row.source.id === sourceId)!;
        await rules.decide(variantId, second.id, reviewerId, { ...decision, expected_review_key: fact.review_key });
        assert.equal((await trx('technical_spec_alias_rule').where({ id: first.rule.id }).first()).is_active, false);
        fact = (await service.read(variantId, editorId)).facts.find((row) => row.source.id === sourceId)!;
        assert.equal(fact.parsed.quantity?.min, 100000); assert.equal(fact.status, 'stale');
        await assert.rejects(trx.transaction((savepoint) => savepoint('technical_spec_alias_rule').where({ id: second.id }).update({ unit: 'VA' })), /immutable/);
      });
      await suite.test('archiving and restoring a spec container invalidates its source reviews without altering raw child values', async () => {
        const { reviewerId, variantId, service } = await reviewFixture(trx, groupId);
        for (const kind of ['variant_spec', 'product_spec'] as const) {
          const containerId = randomUUID(); const sourceId = randomUUID();
          const containerTable = kind === 'variant_spec' ? 'variant_spec_group' : 'spec_group';
          const parentField = kind === 'variant_spec' ? 'product_variant_id' : 'product_group_id';
          const parentId = kind === 'variant_spec' ? variantId : groupId;
          const childField = kind === 'variant_spec' ? 'variant_spec_group_id' : 'spec_group_id';
          await trx(containerTable).insert({ id: containerId, [parentField]: parentId, group_name: `QA source container ${containerId}`, sort_order: 0, updated_at: '2025-01-01T00:00:00Z' });
          await trx(kind).insert({ id: sourceId, [childField]: containerId, spec_name: kind === 'variant_spec' ? 'Tần số' : 'Điện áp', spec_value: kind === 'variant_spec' ? '50 Hz' : '230 V', sort_order: 0 });
          const before = (await service.read(variantId, reviewerId)).facts.find((row) => row.source.id === sourceId)!;
          assert.ok(before); assert.equal(before.status, 'candidate');
          await service.review(variantId, reviewerId, { source_kind: kind, source_id: sourceId, expected_review_key: before.review_key, decision: 'verified', request_key: randomUUID() });
          assert.equal((await service.read(variantId, reviewerId)).facts.find((row) => row.source.id === sourceId)?.status, 'verified');
          await trx(containerTable).where({ id: containerId }).update({ deleted_at: trx.fn.now() });
          assert.equal((await service.read(variantId, reviewerId)).facts.some((row) => row.source.id === sourceId), false);
          await trx(containerTable).where({ id: containerId }).update({ deleted_at: null });
          const restored = (await service.read(variantId, reviewerId)).facts.find((row) => row.source.id === sourceId)!;
          assert.equal(restored.status, 'stale');
          assert.equal(restored.source.value, before.source.value);
          assert.equal(restored.source.updated_at, before.source.updated_at);
        }
      });
      await suite.test('a custom role can receive and lose each technical approval capability independently', async () => {
        const { editorId, roleId, variantId, sourceId, service, rules } = await reviewFixture(trx, groupId);
        const verify = await trx('admin_permission').where({ code: 'technical_spec.verify' }).first('id'); assert.ok(verify);
        const approve = await trx('admin_permission').where({ code: 'spec_alias.review' }).first('id'); assert.ok(approve);
        const fact = (await service.read(variantId, editorId)).facts.find((row) => row.source.id === sourceId)!;
        const input = { source_kind: 'variant_attribute' as const, source_id: sourceId, expected_review_key: fact.review_key, decision: 'verified' as const, request_key: randomUUID() };
        await trx('admin_role_permission').insert({ admin_role_id: roleId, admin_permission_id: verify.id });
        await service.review(variantId, editorId, input);
        const draft = (await rules.create(variantId, editorId, { source_kind: 'variant_attribute', source_id: sourceId, key: 'power_factor', scope_kind: 'category' })).rule;
        const decision = { decision: 'approved' as const, source_kind: 'variant_attribute' as const, source_id: sourceId, expected_review_key: (await service.read(variantId, editorId)).facts.find((row) => row.source.id === sourceId)!.review_key };
        await assert.rejects(rules.decide(variantId, draft.id, editorId, decision), { code: 'AUTH_FORBIDDEN' });
        await trx('admin_role_permission').insert({ admin_role_id: roleId, admin_permission_id: approve.id });
        const approved = (await rules.decide(variantId, draft.id, editorId, decision)).rule;
        await trx('admin_role_permission').where({ admin_role_id: roleId, admin_permission_id: verify.id }).delete();
        await assert.rejects(service.review(variantId, editorId, { ...input, request_key: randomUUID() }), { code: 'AUTH_FORBIDDEN' });
        await rules.setActive(approved.id, editorId, false, String(approved.activation_epoch));
        await trx('admin_role_permission').where({ admin_role_id: roleId, admin_permission_id: approve.id }).delete();
        await assert.rejects(rules.setActive(approved.id, editorId, true, String(BigInt(approved.activation_epoch) + 1n)), { code: 'AUTH_FORBIDDEN' });
      });
      await suite.test('audit failure rolls back review, rule proposal and rule activation without leaving partial approvals', async () => {
        const { editorId, reviewerId, variantId, sourceId, service, rules } = await reviewFixture(trx, groupId);
        const fact = (await service.read(variantId, editorId)).facts.find((row) => row.source.id === sourceId)!;
        const draft = (await rules.create(variantId, editorId, { source_kind: 'variant_attribute', source_id: sourceId, key: 'power_factor', scope_kind: 'category' })).rule;
        await assert.rejects(trx.transaction(async (blocked) => {
          await blocked.raw("CREATE FUNCTION pg_temp.technical_reject_audit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'QA technical audit unavailable'; END $$");
          await blocked.raw('CREATE TRIGGER technical_qa_reject_audit BEFORE INSERT ON audit_log FOR EACH ROW EXECUTE FUNCTION pg_temp.technical_reject_audit()');
          const connection = { db: blocked } as unknown as KnexService;
          const repository = new TechnicalSpecRepository(connection);
          const reviews = new TechnicalSpecService(connection, repository);
          const proposals = new TechnicalSpecRuleService(connection, repository);
          await assert.rejects(reviews.review(variantId, reviewerId, { source_kind: 'variant_attribute', source_id: sourceId, expected_review_key: fact.review_key, decision: 'verified', request_key: randomUUID() }), /QA technical audit unavailable/);
          assert.equal(Number((await blocked('technical_spec_review').where({ product_variant_id: variantId }).count('* as total').first())!.total), 0);
          await assert.rejects(proposals.decide(variantId, draft.id, reviewerId, { decision: 'approved', source_kind: 'variant_attribute', source_id: sourceId, expected_review_key: fact.review_key }), /QA technical audit unavailable/);
          assert.equal((await blocked('technical_spec_alias_rule').where({ id: draft.id }).first()).status, 'draft');
          await assert.rejects(proposals.create(variantId, editorId, { source_kind: 'variant_attribute', source_id: sourceId, key: 'power_factor', unit: '1', scope_kind: 'category' }), /QA technical audit unavailable/);
          assert.equal(Number((await blocked('technical_spec_alias_rule').where({ created_by: editorId }).count('* as total').first())!.total), 1);
          throw new ExpectedRollback();
        }), ExpectedRollback);
        assert.equal((await service.read(variantId, editorId)).facts.find((row) => row.source.id === sourceId)?.status, 'candidate');
      });
      throw new ExpectedRollback();
    }), ExpectedRollback);
  } finally { await db.destroy(); }
});

test('independent PostgreSQL connections serialize review retries and reject competing stale decisions', async () => {
  assert.match(process.env.DATABASE_NAME ?? '', /_qa_nia_\d{13}$/);
  assert.equal(process.env.AI_PROVIDER, 'openai'); assert.equal(process.env.AI_LIVE_REQUESTS_ENABLED, 'true');
  const db: Knex = require('knex')({ client: 'pg', pool: { min: 0, max: 4 }, connection: { host: process.env.DATABASE_HOST, port: Number(process.env.DATABASE_PORT), database: process.env.DATABASE_NAME, user: process.env.DATABASE_USER, password: process.env.DATABASE_PASSWORD } });
  const groupId = randomUUID();
  let fixture: Awaited<ReturnType<typeof reviewFixture>> | undefined;
  try {
    const group = await db('product_group').whereNull('deleted_at').first(); assert.ok(group);
    await db.transaction(async (trx) => {
      await trx('product_group').insert({ ...group, id: groupId, slug: `qa-technical-concurrent-${groupId}`, name: 'QA technical concurrent', publish_status: 'unpublished', technical_fact_epoch: 0 });
      fixture = await reviewFixture(trx, groupId);
    });
    const { variantId, sourceId, reviewerId } = fixture!;
    const connection = { db } as unknown as KnexService;
    const service = new TechnicalSpecService(connection, new TechnicalSpecRepository(connection));
    let fact = (await service.read(variantId, reviewerId)).facts.find((row) => row.source.id === sourceId)!;
    const input = { source_kind: 'variant_attribute' as const, source_id: sourceId, expected_review_key: fact.review_key, decision: 'verified' as const, request_key: randomUUID() };
    const retries = await Promise.all([service.review(variantId, reviewerId, input), service.review(variantId, reviewerId, input)]);
    assert.equal(retries[0].id, retries[1].id);
    assert.deepEqual(retries.map((row) => row.replayed).sort(), [false, true]);
    fact = (await service.read(variantId, reviewerId)).facts.find((row) => row.source.id === sourceId)!;
    const competing = await Promise.allSettled([
      service.review(variantId, reviewerId, { ...input, request_key: randomUUID(), expected_review_key: fact.review_key }),
      service.review(variantId, reviewerId, { ...input, request_key: randomUUID(), expected_review_key: fact.review_key, decision: 'rejected', reason: 'QA competing reviewer correction' })
    ]);
    assert.equal(competing.filter((row) => row.status === 'fulfilled').length, 1);
    const failed = competing.find((row) => row.status === 'rejected') as PromiseRejectedResult;
    assert.equal(failed.reason.code, 'SPEC_REVIEW_STALE');
    assert.equal(Number((await db('technical_spec_review').where({ product_variant_id: variantId }).count('* as total').first())!.total), 2);
    assert.equal((await db('variant_attribute').where({ id: sourceId }).first()).attribute_value, '0.95');
    // This committed fixture lives only in the guarded QA copy; immutable review history is preserved.
  } finally {
    if (fixture) {
      await db('product_variant').where({ id: fixture.variantId }).update({ deleted_at: db.fn.now() });
      await db('admin_user').whereIn('id', [fixture.editorId, fixture.reviewerId]).update({ status: 'locked', deleted_at: db.fn.now() });
    }
    await db('product_group').where({ id: groupId }).update({ deleted_at: db.fn.now() });
    await db.destroy();
  }
});

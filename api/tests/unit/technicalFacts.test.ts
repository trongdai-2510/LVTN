import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { buildTechnicalFacts, type FactBinding, type TechnicalReview, type TechnicalSource } from '../../src/modules/technical-specs/technicalFacts';
import type { SpecAliasRule } from '../../src/modules/technical-specs/canonicalSpecs';

const binding: FactBinding = { variant_id: 'variant-a', group_id: 'group-a', model_code: 'MODEL-A', brand_id: 'brand-a', category_id: 'category-a', variant_epoch: '1', group_epoch: '1', public_eligible: true };
const source: TechnicalSource = { id: 'source-a', kind: 'variant_attribute', variant_id: binding.variant_id, group_id: binding.group_id, label: 'Công suất', value: '100 W', updated_at: '2026-11-21T00:00:00Z' };
function approve(item = source, rules: SpecAliasRule[] = [], context = binding, sequence = '1'): TechnicalReview {
  const fact = buildTechnicalFacts(context, [item], rules, [])[0];
  return { id: `review-${sequence}`, source_kind: item.kind, source_id: item.id, product_variant_id: context.variant_id, source_fingerprint: fact.source_fingerprint, decision: 'verified', reviewer_id: 'reviewer', reviewed_at: source.updated_at, sequence };
}
test('a valid parse without an explicit matching review remains a candidate', () => {
  assert.equal(buildTechnicalFacts(binding, [source], [], [])[0].status, 'candidate');
  assert.equal(buildTechnicalFacts(binding, [source], [], [approve()])[0].status, 'verified');
});
for (const [label, changedSource, changedBinding] of [
  ['source value', { ...source, value: '150 W' }, binding],
  ['source label', { ...source, label: 'Rated power' }, binding],
  ['source version', { ...source, updated_at: '2026-11-21T00:00:01Z' }, binding],
  ['variant lifecycle', source, { ...binding, variant_epoch: '2' }],
  ['group lifecycle', source, { ...binding, group_epoch: '2' }],
  ['brand', source, { ...binding, brand_id: 'brand-b' }],
  ['category', source, { ...binding, category_id: 'category-b' }],
  ['model code', source, { ...binding, model_code: 'MODEL-B' }],
  ['publication eligibility', source, { ...binding, public_eligible: false }]
] as Array<[string, TechnicalSource, FactBinding]>) {
  test(`a changed ${label} invalidates the previous technical review`, () => {
    assert.equal(buildTechnicalFacts(changedBinding, [changedSource], [], [approve()])[0].status, 'stale');
  });
}
test('raw facts from different models cannot be merged into one verified device', () => {
  assert.throws(() => buildTechnicalFacts(binding, [{ ...source, variant_id: 'variant-b' }], [], [approve()]), /SPEC_SOURCE_SCOPE_VIOLATION/);
  assert.throws(() => buildTechnicalFacts(binding, [{ ...source, group_id: 'group-b' }], [], [approve()]), /SPEC_SOURCE_SCOPE_VIOLATION/);
  assert.equal(buildTechnicalFacts(binding, [source], [], [{ ...approve(), product_variant_id: 'variant-b' }])[0].status, 'candidate');
});
test('conflicting verified group and variant facts remain conflicts; matching sources can agree', () => {
  const parent = { ...source, id: 'parent-source', kind: 'product_spec' as const, variant_id: null, value: '150 W' };
  const facts = buildTechnicalFacts(binding, [source, parent], [], [approve(), approve(parent)]);
  assert.deepEqual(facts.map((fact) => fact.status), ['conflict', 'conflict']);
  const matching = { ...parent, value: source.value };
  assert.deepEqual(buildTechnicalFacts(binding, [source, matching], [], [approve(), approve(matching)]).map((fact) => fact.status), ['verified', 'verified']);
});
test('deactivating then reactivating an alias cannot revive a previous verification', () => {
  const rule: SpecAliasRule = { id: 'rule-a', version: 1, activation_epoch: 1, status: 'approved', alias: 'Thông số', key: 'active_power', unit: 'W', scope: { brand_id: binding.brand_id } };
  const generic = { ...source, label: 'Thông số', value: '100' };
  const review = approve(generic, [rule]);
  assert.equal(buildTechnicalFacts(binding, [generic], [{ ...rule, activation_epoch: 3 }], [review])[0].status, 'stale');
  assert.equal(buildTechnicalFacts(binding, [generic], [], [review])[0].status, 'stale');
});
test('unreviewed contradictory evidence blocks an older verified fact until a reviewer excludes the bad source', () => {
  const parent = { ...source, id: 'new-parent', kind: 'product_spec' as const, variant_id: null, value: '150 W' };
  assert.equal(buildTechnicalFacts(binding, [source, parent], [], [approve()])[0].status, 'conflict');
  const rejected = { ...approve(parent), id: 'rejected-parent', decision: 'rejected' as const, sequence: '2' };
  assert.equal(buildTechnicalFacts(binding, [source, parent], [], [approve(), rejected])[0].status, 'verified');
});
test('a later rejection wins and its review key prevents overwriting it with an older UI decision', () => {
  const first = approve(); const rejection = { ...first, id: 'review-2', decision: 'rejected' as const, sequence: '2' };
  const older = buildTechnicalFacts(binding, [source], [], [first])[0];
  const current = buildTechnicalFacts(binding, [source], [], [rejection, first])[0];
  assert.equal(current.status, 'rejected'); assert.notEqual(current.review_key, older.review_key);
});

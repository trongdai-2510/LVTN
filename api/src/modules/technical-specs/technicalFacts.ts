import { createHash } from 'node:crypto';
import { type ParsedSpec, type SpecAliasRule, type SpecScope } from './canonicalSpecs';
import {interpretSelectionSource} from '../product-selection/selectionAttributeFacts';

export type SpecSourceKind = 'variant_attribute' | 'variant_spec' | 'product_spec';
export interface TechnicalSource {
  id: string; kind: SpecSourceKind; variant_id: string | null; group_id: string;
  label: string; value: string; updated_at: string;
  container_id?: string; container_updated_at?: string;
}
export interface FactBinding extends SpecScope {
  variant_id: string; group_id: string; model_code: string | null;
  variant_epoch: string; group_epoch: string; public_eligible: boolean;
}
export interface TechnicalReview {
  id: string; source_kind: SpecSourceKind; source_id: string; product_variant_id: string;
  source_fingerprint: string; decision: 'verified' | 'rejected'; sequence: string;
  reviewer_id: string; reviewed_at: string;
}
export interface TechnicalFact {
  source: TechnicalSource; parsed: ParsedSpec; source_fingerprint: string; review_key: string;
  status: ParsedSpec['status'] | 'verified' | 'rejected' | 'stale' | 'conflict';
  review: TechnicalReview | null; public_eligible: boolean;
}
function ordered(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(ordered);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => [key, ordered(item)]));
  return value;
}
export function factFingerprint(value: unknown) { return createHash('sha256').update(JSON.stringify(ordered(value))).digest('hex'); }

/** Rebuild from raw source + currently approved rules on EVERY read. No cached approval can outlive its source. */
export function buildTechnicalFacts(binding: FactBinding, sources: readonly TechnicalSource[], rules: readonly SpecAliasRule[], reviews: readonly TechnicalReview[]): TechnicalFact[] {
  const latest = new Map<string, TechnicalReview>();
  for (const review of reviews) {
    if (review.product_variant_id !== binding.variant_id) continue;
    const key = `${review.source_kind}:${review.source_id}`;
    if (!latest.has(key) || BigInt(latest.get(key)!.sequence) < BigInt(review.sequence)) latest.set(key, review);
  }
  const facts = sources.map((source): TechnicalFact => {
    if (source.group_id !== binding.group_id || (source.variant_id !== null && source.variant_id !== binding.variant_id) || (source.kind !== 'product_spec' && source.variant_id == null)) throw new Error('SPEC_SOURCE_SCOPE_VIOLATION');
    const parsed = interpretSelectionSource({ label: source.label, value: source.value }, { brand_id: binding.brand_id, category_id: binding.category_id, source_kind: source.kind }, rules);
    const hash = factFingerprint({ binding, source, parsed });
    const review = latest.get(`${source.kind}:${source.id}`) ?? null;
    const status = review && review.source_fingerprint !== hash ? 'stale' : review?.decision === 'rejected' ? 'rejected' : review?.decision === 'verified' && parsed.status === 'candidate' ? 'verified' : parsed.status;
    return { source: { ...source }, parsed, source_fingerprint: hash, review_key: factFingerprint({ source_fingerprint: hash, review_id: review?.id ?? null }), status, review, public_eligible: binding.public_eligible };
  });
  // Newly changed/unreviewed group evidence can contradict an older verified variant.
  // An explicit rejection can exclude a bad source; first-match priority cannot.
  const byMeaning = new Map<string, TechnicalFact[]>();
  for (const fact of facts) {
    if (fact.status === 'rejected' || !fact.parsed.key) continue;
    const meaning = factFingerprint({ key: fact.parsed.key, qualifiers: fact.parsed.qualifiers });
    const entries = byMeaning.get(meaning) ?? []; entries.push(fact); byMeaning.set(meaning, entries);
  }
  for (const entries of byMeaning.values()) {
    if (entries.some((fact) => fact.status === 'verified') && new Set(entries.map((fact) => factFingerprint({ quantity: fact.parsed.quantity, text: fact.parsed.text }))).size > 1) for (const fact of entries) fact.status = 'conflict';
  }
  return facts;
}

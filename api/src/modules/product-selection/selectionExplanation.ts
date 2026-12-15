import type { SelectionCriterion } from './selectionPolicy';

export function selectionRequestedValue(rule: SelectionCriterion) {
  const value = Array.isArray(rule.value) ? rule.value.join('; ') : typeof rule.value === 'boolean' ? rule.value ? 'Có' : 'Không'
    : typeof rule.value === 'object' ? `${rule.value.min}–${rule.value.max}` : String(rule.value);
  const prefix = rule.operator === 'min' ? 'Tối thiểu ' : rule.operator === 'max' ? 'Tối đa ' : rule.operator === 'containsEnum' ? 'Có đủ: ' : rule.operator === 'in' ? 'Một trong: ' : '';
  const qualifier = rule.qualifiers?.voltage_v ? ` · tại ${rule.qualifiers.voltage_v} V ${rule.qualifiers.current_type ?? ''}` : '';
  return prefix + value + (rule.unit && rule.unit !== '1' ? ` ${rule.unit}` : '') + qualifier;
}

interface RankedCandidate { status: 'pass' | 'unknown' | 'fail'; product_group_id: string; product_variant_id: string | null; criteria: Array<{ state: 'pass' | 'unknown' | 'fail'; severity: string }> }
/** Hard conditions decide eligibility. Explicit preferences only order candidates inside that class. */
export function compareSelectionCandidates(a: RankedCandidate, b: RankedCandidate) {
  const order = { pass: 0, unknown: 1, fail: 2 };
  const pref = (item: RankedCandidate, state: string) => item.criteria.filter(row => row.severity === 'preference' && row.state === state).length;
  const hard = (item: RankedCandidate, state: string) => item.criteria.filter(row => row.severity === 'hard' && row.state === state).length;
  return order[a.status] - order[b.status] || hard(a, 'fail') - hard(b, 'fail') || pref(b, 'pass') - pref(a, 'pass')
    || pref(a, 'fail') - pref(b, 'fail') || hard(b, 'pass') - hard(a, 'pass')
    || a.product_group_id.localeCompare(b.product_group_id) || (a.product_variant_id ?? '').localeCompare(b.product_variant_id ?? '');
}

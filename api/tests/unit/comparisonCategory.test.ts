import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { assertComparisonCategory } from '../../src/modules/product-selection/comparisonCategory';
import { compareSelectionCandidates, selectionRequestedValue } from '../../src/modules/product-selection/selectionExplanation';
import type { SelectionCriterion } from '../../src/modules/product-selection/selectionPolicy';

test('comparison follows the website main category, including sibling subcategories, without mixing different equipment groups', () => {
  const cable = { category_id: 'wire', category_name: 'Dây điện', comparison_category_id: 'conductors', comparison_category_name: 'Dây dẫn' };
  assert.doesNotThrow(() => assertComparisonCategory(undefined, cable));
  assert.doesNotThrow(() => assertComparisonCategory(cable, { ...cable }));
  assert.doesNotThrow(() => assertComparisonCategory(cable, { category_id: 'cable', comparison_category_id: 'conductors' }));
  assert.doesNotThrow(() => assertComparisonCategory(cable, { category_id: 'conductors' }));
  for (const category_id of ['pipe', 'lamp', 'other-main-category', '']) {
    assert.throws(() => assertComparisonCategory(cable, { category_id }), { code: 'COMPARISON_CATEGORY_MISMATCH' });
  }
});

test('preference matches rank inside a hard-eligibility class and cannot promote hard failures', () => {
  const row = (id: string, status: 'pass' | 'unknown' | 'fail', preferences: number, failed = 0) => ({ product_group_id: id, product_variant_id: id, status,
    criteria: [...Array.from({ length: preferences }, () => ({ severity: 'preference', state: 'pass' as const })), ...Array.from({ length: failed }, () => ({ severity: 'hard', state: 'fail' as const }))] });
  const items = [row('bad', 'fail', 10, 1), row('uncertain', 'unknown', 8), row('good', 'pass', 1), row('best', 'pass', 2)].sort(compareSelectionCandidates);
  assert.deepEqual(items.map(item => item.product_group_id), ['best', 'good', 'uncertain', 'bad']);
});

test('explanation preserves units, thresholds and voltage context rather than inventing a fit score', () => {
  assert.equal(selectionRequestedValue({ operator: 'min', value: 10, unit: 'kA', qualifiers: { voltage_v: 400, current_type: 'AC' } } as SelectionCriterion), 'Tối thiểu 10 kA · tại 400 V AC');
});

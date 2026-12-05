import assert from 'node:assert/strict';
import test from 'node:test';

import { buildVariantPickerPlan } from '../src/features/product-detail/variant-config.ts';
import { buildVariantFacts, normalizePowerDisplay } from '../src/features/product-detail/variantFacts.ts';
import { buildDerivedValues } from '../src/features/product-detail/variantDerivedValues.ts';

function variant(id, name, temperature, highlightedTemperature) {
  return {
    id,
    model_code: id,
    variant_name: name,
    spec_groups: [{
      id: `attributes:${id}`,
      group_name: 'Thông số biến thể',
      items: [{
        id: `cct:${id}`,
        spec_name: 'Nhiệt độ màu (CCT)',
        spec_value: temperature,
        sort_order: 1
      }]
    }],
    highlight_specs: highlightedTemperature === undefined ? [] : [{
      id: `highlight:${id}`,
      display_label: 'Nhiệt độ màu (CCT)',
      display_value: highlightedTemperature,
      sort_order: 1
    }]
  };
}

test('the variant picker uses the saved CCT highlight instead of a malformed stale attribute', () => {
  const variants = [
    variant('DLBL2-9T', 'Đèn led 9W AST', '6000', '6000'),
    variant('DLBL2-9N', 'Đèn led 9W trung tính', '4000 (1', '4000')
  ];
  const plan = buildVariantPickerPlan(variants, {
    categoryName: 'Đèn LED',
    productName: 'Đèn led downlight viền bạc phi 140mm'
  });
  const temperatureGroup = plan.groups.find((group) => group.id === 'light-color');

  assert.equal(plan.mode, 'attribute');
  assert.deepEqual(temperatureGroup?.options.map((option) => option.displayValue), ['6000', '4000']);
  assert.equal(plan.items[1].groupValues['light-color']?.displayValue, '4000');
});

test('an incomplete parenthesized CCT value is never exposed as a configuration option', () => {
  const plan = buildVariantPickerPlan([
    variant('DLBL2-9T', 'Đèn led 9W AST', '6000', '6000'),
    variant('DLBL2-9N', 'Đèn led 9W trung tính', '4000 (1')
  ], { categoryName: 'Đèn LED' });

  assert.ok(plan.groups.every((group) =>
    group.options.every((option) => !option.displayValue.includes('4000 (1'))
  ));
});

function powerFacts(label, value) { return buildVariantFacts([{ id: 'g', group_name: 'Raw source', items: [{ id: 'source', spec_name: label, spec_value: value, sort_order: 0 }] }]); }
test('public configuration never invents wattage from bare values, generic labels or a manufacturer model number', () => {
  const model = { id: 'v', model_code: 'DL-150-T', variant_name: 'Đèn kiểm tra', spec_groups: [] };
  for (const [label, value] of [['Công suất', '0,95'], ['Thông số', '150W'], ['Power factor', '0.95'], ['Power efficiency', '100W']]) {
    assert.equal(buildDerivedValues(powerFacts(label, value), model, { categoryName: 'Đèn LED' }).power, null);
  }
  assert.equal(normalizePowerDisplay('150'), null);
  assert.equal(normalizePowerDisplay('1kW'), '1000W');
  assert.equal(normalizePowerDisplay('150.25W'), '150.25W');
  assert.equal(normalizePowerDisplay('1,000W'), null);
  assert.equal(buildDerivedValues(powerFacts('Công suất (W)', '25'), model, {}).power?.displayValue, '25W');
});

test('conflicting source wattages remain unresolved instead of using the first source or the model name', () => {
  const facts = [...powerFacts('Công suất', '100W'), ...powerFacts('Rated power', '200W')];
  assert.equal(buildDerivedValues(facts, { id: 'v', model_code: 'LED-100W', variant_name: 'Đèn 100W', spec_groups: [] }, { categoryName: 'Đèn LED' }).power, null);
});

test('a labelled current wins over generic facts; invalid labelled values still allow the generic fallback', () => {
  const model = { id: 'v', model_code: 'ST-16', variant_name: 'Model kiểm tra', spec_groups: [] };
  const generic = powerFacts('Thông số', '10A');
  const labelled = powerFacts('Dòng tải', '16A');
  assert.equal(buildDerivedValues([...generic, ...labelled], model, {}).current?.displayValue, '16A');
  assert.equal(buildDerivedValues([...powerFacts('Dòng tải', 'Chưa có'), ...generic], model, {}).current?.displayValue, '10A');
});

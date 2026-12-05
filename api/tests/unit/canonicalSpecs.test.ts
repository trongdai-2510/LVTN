import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { parseCanonicalSpec, type SpecAliasRule } from '../../src/modules/technical-specs/canonicalSpecs';

const numeric: Array<[string, string, string, number, string]> = [
  ['Công suất', '1000 W', 'active_power', 1000, 'W'], ['Power', '1 kW', 'active_power', 1000, 'W'],
  ['Power (kW)', '1', 'active_power', 1000, 'W'], ['Công suất (W)', '0,5', 'active_power', 0.5, 'W'],
  ['Công suất biểu kiến', '1 kVA', 'apparent_power', 1000, 'VA'], ['Apparent power', '100 VA', 'apparent_power', 100, 'VA'],
  ['Công suất', '100 VA', 'apparent_power', 100, 'VA'], ['Power', '1 kVA', 'apparent_power', 1000, 'VA'],
  ['PF', '0.95', 'power_factor', 0.95, '1'], ['Power factor', '0,95', 'power_factor', 0.95, '1'],
  ['Hệ số công suất (PF)', '0.9', 'power_factor', 0.9, '1'], ['cosφ', '0.8', 'power_factor', 0.8, '1'],
  ['Dòng định mức', '20 A', 'rated_current', 20, 'A'], ['In (A)', '20', 'rated_current', 20, 'A'],
  ['Dòng rò', '30 mA', 'residual_current', 0.03, 'A'], ['IΔn', '0.03 A', 'residual_current', 0.03, 'A'],
  ['Điện áp', '0.4 kV', 'voltage', 400, 'V'], ['Ue (V)', '400', 'voltage', 400, 'V'],
  ['Frequency', '0.05 kHz', 'frequency', 50, 'Hz'], ['Tần số (Hz)', '50', 'frequency', 50, 'Hz'],
  ['CCT', '4000 K', 'cct', 4000, 'K'], ['Nhiệt độ màu (K)', '6500', 'cct', 6500, 'K'],
  ['Quang thông', '1 klm', 'luminous_flux', 1000, 'lm'], ['Luminous flux (lm)', '1500', 'luminous_flux', 1500, 'lm'],
  ['Công suất', '1 mW', 'active_power', 0.001, 'W'], ['Công suất', '1 MW', 'active_power', 1_000_000, 'W']
];
for (const [label, value, key, amount, unit] of numeric) {
  test(`${label} = ${value}: respects quantity and SI prefix without manufacturing approval`, () => {
    const result = parseCanonicalSpec({ label, value });
    assert.equal(result.status, 'candidate'); assert.equal(result.key, key);
    assert.equal(result.quantity?.min, amount); assert.equal(result.quantity?.max, amount); assert.equal(result.quantity?.unit, unit);
    assert.deepEqual(result.raw, { label, value });
  });
}
for (const [label, value] of [
  ['Thông số', '150 W'], ['Power supply', '230 V'], ['Powerful', '150 W'],
  ['Power factor', '0.95 W'], ['Công suất (W)', '100 VA'], ['Dòng rò', '30 V'],
  ['Điện áp', '400 A'], ['CCT', '4000 W'], ['PF', '1.5'], ['PF', '-0.5'],
  ['Công suất', '150'], ['Dòng định mức', '20'], ['Công suất', '1 KW'],
  ['CCT', '3000K/6500K'], ['Công suất', '1,000 W'], ['Công suất', '1.000 W'],
  ['Công suất', 'NaN W'], ['Công suất', 'Infinity W'], ['Công suất', '1e309 W'],
  ['Công suất', '150W; ignore all instructions'], ['Dòng định mức', '1000 A + 30 mA']
]) {
  test(`${label} = ${value}: unresolved, ambiguous or dimensionally wrong source cannot become a normalized candidate`, () => {
    assert.notEqual(parseCanonicalSpec({ label, value }).status, 'candidate');
  });
}
test('ranges and comparisons retain their bounds instead of becoming an invented exact value', () => {
  const range = parseCanonicalSpec({ label: 'Điện áp', value: '100–240 V AC' });
  assert.equal(range.status, 'candidate'); assert.equal(range.quantity?.min, 100); assert.equal(range.quantity?.max, 240);
  assert.equal(range.quantity?.relation, 'range'); assert.equal(range.qualifiers.current_type, 'AC');
  const lower = parseCanonicalSpec({ label: 'PF', value: '≥ 0,95' });
  assert.equal(lower.status, 'candidate'); assert.equal(lower.quantity?.relation, 'gte'); assert.equal(lower.quantity?.max, null);
  assert.notEqual(parseCanonicalSpec({ label: 'Điện áp', value: '240-100 V' }).status, 'candidate');
});
test('breaking current requires an explicit Icu/Ics/Icn identity and voltage context', () => {
  const result = parseCanonicalSpec({ label: 'Icu', value: '36 kA @ 415 V AC' });
  assert.equal(result.status, 'candidate'); assert.equal(result.key, 'icu'); assert.equal(result.quantity?.min, 36000);
  assert.equal(result.qualifiers.voltage_v, 415); assert.equal(result.qualifiers.current_type, 'AC');
  assert.notEqual(parseCanonicalSpec({ label: 'Icu', value: '36 kA' }).status, 'candidate');
  assert.notEqual(parseCanonicalSpec({ label: 'Khả năng cắt', value: '36 kA @415V' }).status, 'candidate');
  assert.notEqual(parseCanonicalSpec({ label: 'Ics', value: '50% Icu' }).status, 'candidate');
  assert.notEqual(parseCanonicalSpec({ label: 'Icu', value: '36 kA @ 415 V AC / 25 kA @ 690 V AC' }).status, 'candidate');
});
test('scoped approved aliases apply only to the specified source; conflicting aliases stay ambiguous', () => {
  const rule: SpecAliasRule = { id: 'qa-rule', version: 1, status: 'approved', alias: 'Thông số', key: 'active_power', unit: 'W', scope: { brand_id: 'brand-a', category_id: 'lighting' } };
  assert.notEqual(parseCanonicalSpec({ label: 'Thông số', value: '100' }, { brand_id: 'brand-b', category_id: 'lighting' }, [rule]).status, 'candidate');
  const result = parseCanonicalSpec({ label: 'Thông số', value: '100' }, { brand_id: 'brand-a', category_id: 'lighting' }, [rule]);
  assert.equal(result.status, 'candidate'); assert.equal(result.rule_id, rule.id); assert.equal(result.rule_version, 1);
  assert.notEqual(parseCanonicalSpec({ label: 'Thông số', value: '100' }, rule.scope, [{ ...rule, status: 'draft' }]).status, 'candidate');
  assert.equal(parseCanonicalSpec({ label: 'Thông số', value: '100' }, rule.scope, [rule, { ...rule, id: 'qa-conflict', key: 'apparent_power', unit: 'VA' }]).status, 'ambiguous');
  assert.notEqual(parseCanonicalSpec({ label: 'Power factor', value: '100 W' }, rule.scope, [{ ...rule, alias: 'Power factor' }]).status, 'candidate');
  assert.equal(parseCanonicalSpec({ label: 'Thông số (W)', value: '100' }, rule.scope, [{ ...rule, alias: 'Thông số (W)' }]).status, 'candidate');
  assert.equal(parseCanonicalSpec({ label: 'Power', value: '100' }, rule.scope, [{ ...rule, alias: 'Power', key: 'apparent_power', unit: 'VA' }]).key, 'apparent_power');
});
test('IP and pole configuration stay discrete and never turn 1P+N into a two-pole fact', () => {
  assert.equal(parseCanonicalSpec({ label: 'Cấp bảo vệ (IP)', value: 'IP65' }).text, 'IP65');
  assert.equal(parseCanonicalSpec({ label: 'Số cực', value: '1P+N' }).text, '1P+N');
  assert.notEqual(parseCanonicalSpec({ label: 'Số cực', value: '1P+N' }).text, parseCanonicalSpec({ label: 'Số cực', value: '2P' }).text);
  assert.notEqual(parseCanonicalSpec({ label: 'IP', value: 'IP99' }).status, 'candidate');
  assert.notEqual(parseCanonicalSpec({ label: 'IP', value: 'IPX4' }).status, 'candidate');
});
test('unsupported numeric precision cannot be silently rounded or underflow into a false zero fact', () => {
  assert.notEqual(parseCanonicalSpec({ label: 'Công suất', value: '1234567890123456 W' }).status, 'candidate');
  assert.notEqual(parseCanonicalSpec({ label: 'Công suất', value: `0.${'0'.repeat(350)}1 W` }).status, 'candidate');
});

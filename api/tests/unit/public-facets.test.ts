import 'reflect-metadata';

import { strict as assert } from 'node:assert';
import { test } from 'node:test';

import {
  buildPublicSpecFacetGroups,
  mergeSelectedPublicSpecFacetGroups
} from '../../src/modules/public/public.service';

test('public spec facets keep canonical groups, deduplicate counts, and cap option floods', () => {
  const dimensionRows = Array.from({ length: 120 }, (_, index) => ({
    product_group_id: `group-${index}`,
    spec_name: 'Kích thước',
    spec_value: `${index + 1}x${index + 2}mm`
  }));
  dimensionRows.push({
    product_group_id: 'group-duplicate',
    spec_name: 'Kích thước',
    spec_value: '1x2mm'
  });

  const groups = buildPublicSpecFacetGroups([
    ...dimensionRows,
    {
      product_group_id: 'group-packaging',
      spec_name: 'Đóng gói',
      spec_value: 'Hộp 10 chiếc'
    }
  ]);
  const sizeGroup = groups.find((group) => group.key === 'size');

  assert.equal(groups.some((group) => group.key.startsWith('raw:')), false);
  assert.equal(sizeGroup?.options.length, 100);
  assert.equal(
    sizeGroup?.options.find((option) => option.label === '1x2mm')?.count,
    2
  );
});

test('selected legacy raw facets remain visible even when unselected raw groups are suppressed', () => {
  const selection = {
    group_key: 'raw:bao hanh',
    option_key: '24 thang',
    matchers: [{ spec_name: 'Bảo hành', spec_value: '24 tháng' }]
  };
  const groups = mergeSelectedPublicSpecFacetGroups({
    baseGroups: [],
    scopedGroups: [],
    selections: [selection]
  });

  assert.equal(groups.length, 1);
  assert.equal(groups[0].key, selection.group_key);
  assert.equal(groups[0].label, 'Bảo hành');
  assert.equal(groups[0].options.length, 1);
  assert.equal(groups[0].options[0].label, '24 tháng');
  assert.equal(groups[0].options[0].count, 0);
});

test('power factor is not mislabeled as wattage', () => {
  const groups = buildPublicSpecFacetGroups([
    {
      product_group_id: 'group-a',
      spec_name: 'Công suất',
      spec_value: '10W'
    },
    {
      product_group_id: 'group-b',
      spec_name: 'Công suất định mức',
      spec_value: '20 W'
    },
    {
      product_group_id: 'group-c',
      spec_name: 'Hệ số công suất (PF)',
      spec_value: '0.5'
    }
  ]);
  const powerGroup = groups.find((group) => group.key === 'power');

  assert.deepEqual(
    powerGroup?.options.map((option) => option.label),
    ['10W', '20W']
  );
  assert.equal(
    powerGroup?.options.some((option) => option.label === '0.5W'),
    false
  );
});

test('public wattage facets require an exact technical label and explicit source unit', () => {
  const groups = buildPublicSpecFacetGroups([
    { product_group_id: 'bare', spec_name: 'Công suất', spec_value: '0,95' },
    { product_group_id: 'generic', spec_name: 'Thông số', spec_value: '150W' },
    { product_group_id: 'unknown', spec_name: 'Power efficiency', spec_value: '150W' },
    { product_group_id: 'va', spec_name: 'Power', spec_value: '100VA' },
    { product_group_id: 'label-unit', spec_name: 'Công suất (W)', spec_value: '25' },
    { product_group_id: 'si', spec_name: 'Công suất', spec_value: '1kW' },
    { product_group_id: 'precision', spec_name: 'Công suất', spec_value: '150.25W' }
  ]);
  const power = groups.find((group) => group.key === 'power');
  assert.deepEqual(power?.options.map((option) => option.label).sort(), ['1000W', '150.25W', '25W']);
});

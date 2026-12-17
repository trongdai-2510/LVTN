import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { reviewMonth } from '../../src/modules/request-work/careReport.service';

test('the reporting month changes at midnight in Vietnam, including the year boundary', (t) => {
  const now = t.mock.method(Date, 'now', () => Date.parse('2026-12-31T16:59:59.999Z'));
  assert.equal(reviewMonth('2026-12'), '2026-12-01');
  assert.throws(() => reviewMonth('2027-01'));
  now.mock.mockImplementation(() => Date.parse('2026-12-31T17:00:00Z'));
  assert.equal(reviewMonth('2027-01'), '2027-01-01');
  assert.equal(reviewMonth('2026-12'), '2026-12-01');
  assert.throws(() => reviewMonth('2027-02'));
});

test('only unambiguous calendar months can be used as review keys', () => {
  for (const value of [null, undefined, '', '2000-00', '2000-13', '2000-2', '2000-01-01', ['2000-01']])
    assert.throws(() => reviewMonth(value));
  assert.equal(reviewMonth('2000-02'), '2000-02-01');
});

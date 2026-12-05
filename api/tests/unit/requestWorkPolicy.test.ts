import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { assertRequestVersion, normalizeInteraction, interactionHash, requestTimelineCursor } from '../../src/modules/request-work/requestWorkPolicy';

test('timeline cursor is bounded by PostgreSQL bigint before a query is sent',()=>{
  assert.equal(requestTimelineCursor(undefined),undefined);
  assert.equal(requestTimelineCursor('9223372036854775807'),'9223372036854775807');
  for(const value of ['','0','-1','1.2','9223372036854775808','99999999999999999999','1;select 1'])assert.throws(()=>requestTimelineCursor(value),{code:'VALIDATION_ERROR'});
});

test('request versions reject missing, fractional and stale preconditions without timestamp truncation', () => {
  for (const value of [undefined, null, 0, 1.5, '1', 2]) assert.throws(() => assertRequestVersion(1, value));
  assert.doesNotThrow(() => assertRequestVersion(2_000_000_000, 2_000_000_000));
});

const input = { request_key: '11111111-1111-4111-8111-111111111111', channel: 'phone', outcome: 'waiting_customer', occurred_at: '2026-11-21T09:30:00+07:00', confirmed: true, summary: ' Đã trao đổi; cần xác nhận tải. ', needed_info: 'Công suất tải', next_step: 'Khách cung cấp thông số' };
test('interactions preserve actual confirmed human activity, never fabricate communication or a sale', () => {
  const value = normalizeInteraction(input, new Date('2026-11-21T03:00:00Z'));
  assert.equal(value.summary, 'Đã trao đổi; cần xác nhận tải.');
  assert.equal(value.occurred_at, '2026-11-21T02:30:00.000Z');
  for (const patch of [{ confirmed: false }, { channel: 'auto_email' }, { outcome: 'sold' }, { summary: ' ' }, { occurred_at: '2026-11-22T00:00:00Z' }, { occurred_at: '2026-02-30T12:00:00Z' }, { request_key: 'bad' }, { extra: 'untrusted' }]) {
    assert.throws(() => normalizeInteraction({ ...input, ...patch }, new Date('2026-11-21T03:00:00Z')));
  }
});
test('idempotency hashes bind the source type, ID, operation and normalized content', () => {
  const normalized = normalizeInteraction(input, new Date('2026-11-21T03:00:00Z'));
  const hash = interactionHash('contact', 'a', normalized);
  assert.notEqual(hash, interactionHash('quote', 'a', normalized));
  assert.notEqual(hash, interactionHash('contact', 'b', normalized));
  assert.notEqual(hash, interactionHash('contact', 'a', { ...normalized, summary: 'Khác' }));
  assert.equal(hash, interactionHash('contact', 'a', normalized));
  assert.equal(interactionHash('contact','AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA',normalized), interactionHash('contact','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',normalized));
});

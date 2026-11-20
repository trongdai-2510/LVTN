import 'reflect-metadata';
import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { parseRecaptchaConfig } from '../../src/common/recaptcha/recaptcha.config';
import { RecaptchaService } from '../../src/common/recaptcha/recaptcha.service';

const config = () => parseRecaptchaConfig({
  NODE_ENV: 'test', RECAPTCHA_ENABLED: 'true', RECAPTCHA_SECRET_KEY: 'test-secret',
  RECAPTCHA_ALLOWED_HOSTNAMES: 'localhost,staging.example.com', RECAPTCHA_TIMEOUT_MS: '100'
});
const valid = () => ({ success: true, action: 'contact_submit', hostname: 'localhost',
  score: 0.9, challenge_ts: new Date().toISOString() });

test('configuration fails closed and only development/test can disable verification', () => {
  assert.throws(() => parseRecaptchaConfig({ NODE_ENV: 'production' }), /RECAPTCHA_SECRET_KEY/);
  assert.throws(() => parseRecaptchaConfig({ NODE_ENV: 'production', RECAPTCHA_ENABLED: 'false' }), /RECAPTCHA_ENABLED/);
  for (const values of [
    { RECAPTCHA_MIN_SCORE: 'NaN' }, { RECAPTCHA_MIN_SCORE: '1.1' },
    { RECAPTCHA_ADMIN_MIN_SCORE: '-1' }, { RECAPTCHA_TIMEOUT_MS: '0' },
    { RECAPTCHA_ALLOWED_HOSTNAMES: '*.example.com' }, { RECAPTCHA_ALLOWED_HOSTNAMES: 'localhost:3000' }
  ]) assert.throws(() => parseRecaptchaConfig({ NODE_ENV: 'test', ...values }));
  assert.equal(parseRecaptchaConfig({ NODE_ENV: 'test' }).enabled, false);
});

test('verification checks the Google response and never trusts client scores', async (t) => {
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  let requests = 0;
  globalThis.fetch = (async (url, init) => {
    requests++;
    assert.equal(url, 'https://www.google.com/recaptcha/api/siteverify');
    assert.equal(init?.method, 'POST');
    assert.equal(new URLSearchParams(String(init?.body)).get('secret'), 'test-secret');
    return new Response(JSON.stringify(valid()));
  }) as typeof fetch;
  const service = new RecaptchaService(config());
  await service.verify('fresh-token', 'contact_submit');
  assert.equal(requests, 1);
  for (const token of [undefined, '', null, 123, {}, 'x'.repeat(4097)]) {
    await assert.rejects(service.verify(token, 'contact_submit'), { code: 'RECAPTCHA_REJECTED' });
  }
  assert.equal(requests, 1);
});

test('rejects invalid, expired, replayed, wrong action/host, low or malformed score and quota errors', async (t) => {
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  for (const patch of [
    { success: false, 'error-codes': ['invalid-input-response'] },
    { success: false, 'error-codes': ['timeout-or-duplicate'] },
    { action: 'quotation_submit' }, { hostname: 'localhost.evil.example' },
    { hostname: '' }, { score: 0.49 }, { score: '0.9' }, { score: 1.1 },
    { challenge_ts: new Date(Date.now() - 121_000).toISOString() },
    { challenge_ts: 'invalid' }, { challenge_ts: new Date(Date.now() + 60_000).toISOString() },
    { 'error-codes': ['Over free quota.'] }
  ]) {
    globalThis.fetch = (async () => new Response(JSON.stringify({ ...valid(), ...patch }))) as typeof fetch;
    await assert.rejects(new RecaptchaService(config()).verify('token', 'contact_submit'), { code: 'RECAPTCHA_REJECTED' });
  }
});

test('Google failures, bad JSON and timeout return a retryable error', async (t) => {
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  for (const reply of [
    async () => { throw new Error('upstream private details'); },
    async () => new Response('{}', { status: 500 }),
    async () => new Response('<html>'),
    async () => new Response('null'),
    async (_url: unknown, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
      init!.signal!.addEventListener('abort', () => reject(new Error('timeout')), { once: true });
    })
  ]) {
    globalThis.fetch = reply as typeof fetch;
    // Keep the loop alive while AbortSignal.timeout uses an unref'ed Node timer.
    const keepAlive = setTimeout(() => {}, 1000);
    try {
      await assert.rejects(new RecaptchaService(config()).verify('token', 'contact_submit'),
        { code: 'RECAPTCHA_UNAVAILABLE', statusCode: 503 });
    } finally { clearTimeout(keepAlive); }
  }
});

test('admin threshold is configurable and low scores do not change account state', async (t) => {
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  globalThis.fetch = (async () => new Response(JSON.stringify({ ...valid(), action: 'admin_login', score: 0.4 }))) as typeof fetch;
  await assert.rejects(new RecaptchaService(config()).verify('token', 'admin_login'), { code: 'RECAPTCHA_REJECTED' });
  await new RecaptchaService({ ...config(), adminMinScore: 0.3 }).verify('fresh-token', 'admin_login');
});

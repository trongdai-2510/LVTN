import 'reflect-metadata';
import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { Module } from '@nestjs/common';
import { APP_GUARD, NestFactory } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { PublicController } from '../../src/modules/public/public.controller';
import { PublicService } from '../../src/modules/public/public.service';
import { AuthController } from '../../src/modules/auth/auth.controller';
import { AuthService } from '../../src/modules/auth/auth.service';
import { RecaptchaGuard } from '../../src/common/recaptcha/recaptcha.guard';
import { RecaptchaService } from '../../src/common/recaptcha/recaptcha.service';
import { RECAPTCHA_CONFIG, parseRecaptchaConfig } from '../../src/common/recaptcha/recaptcha.config';
import { ApiErrorFilter } from '../../src/common/errors/error.filter';
import { ApiResponseInterceptor } from '../../src/common/response/response.interceptor';
import { createValidationPipe } from '../../src/common/validation/validation';
import { KnexService } from '../../src/db/knex.service';

const contact = { full_name: 'QA reCAPTCHA', phone: '0901234567', email: 'qa@example.com', message: 'Test' };

async function harness() {
  const writes: string[] = [];
  const effects = (kind: string) => async () => {
    writes.push(kind);
    return { accepted: kind };
  };
  @Module({
    imports: [ThrottlerModule.forRoot([{ ttl: 60000, limit: 1000 }])],
    controllers: [PublicController, AuthController],
    providers: [
      { provide: APP_GUARD, useClass: ThrottlerGuard },
      { provide: KnexService, useValue: { db: () => { throw new Error('Authentication guard DB must not be used for login.'); } } },
      { provide: PublicService, useValue: { createPublicContactRequest: effects('contact'), createPublicQuoteRequest: effects('quote') } },
      { provide: AuthService, useValue: { login: effects('login') } },
      { provide: RECAPTCHA_CONFIG, useValue: parseRecaptchaConfig({ NODE_ENV: 'test', RECAPTCHA_ENABLED: 'true',
        RECAPTCHA_SECRET_KEY: 'test-secret', RECAPTCHA_ALLOWED_HOSTNAMES: 'localhost' }) },
      RecaptchaService, RecaptchaGuard
    ]
  }) class TestModule {}
  const app = await NestFactory.create(TestModule, { logger: false, abortOnError: false });
  app.useGlobalPipes(createValidationPipe());
  app.useGlobalFilters(new ApiErrorFilter('test'));
  app.useGlobalInterceptors(new ApiResponseInterceptor());
  await app.listen(0, '127.0.0.1');
  const base = await app.getUrl();
  // Capture before replacing fetch so calls to our real HTTP server still work.
  const request = globalThis.fetch;
  const post = async (path: string, body: unknown) => {
    const response = await request(`${base}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    return { status: response.status, body: await response.json() as { ok: boolean; error?: { code: string } } };
  };
  return { app, writes, post };
}

test('real HTTP routes reject direct API bypass before business writes and accept valid tokens', async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  const h = await harness();
  t.after(() => h.app.close());
  const used = new Set<string>();
  globalThis.fetch = (async (_url, init) => {
    const token = new URLSearchParams(String(init?.body)).get('response')!;
    if (used.has(token)) return new Response(JSON.stringify({ success: false, 'error-codes': ['timeout-or-duplicate'] }));
    used.add(token);
    const action = token.split(':')[0];
    return new Response(JSON.stringify({ success: token !== 'invalid', action, hostname: 'localhost', score: 0.9, challenge_ts: new Date().toISOString() }));
  }) as typeof fetch;
  for (const [path, action, data] of [
    ['/public/contact-requests', 'contact_submit', contact],
    ['/public/quote-requests', 'quotation_submit', contact],
    ['/auth/login', 'admin_login', { email: 'qa@example.com', password: 'test-password' }]
  ] as const) {
    assert.equal((await h.post(path, data)).status, 403);
    assert.equal((await h.post(path, { ...data, recaptcha_token: 'invalid' })).status, 403);
    const accepted = await h.post(path, { ...data, recaptcha_token: `${action}:fresh` });
    assert.equal(accepted.status, 201);
    assert.equal(accepted.body.ok, true);
    const replay = await h.post(path, { ...data, recaptcha_token: `${action}:fresh` });
    assert.equal(replay.status, 403);
    assert.equal(replay.body.error?.code, 'RECAPTCHA_REJECTED');
    assert.equal((await h.post(path, { ...data, recaptcha_token: `${action}:fresh2` })).status, 201);
    assert.equal((await h.post(path, { ...data, recaptcha_token: `${action}:fresh3` })).status, 429);
  }
  assert.deepEqual(h.writes, ['contact', 'contact', 'quote', 'quote', 'login', 'login']);
});

test('action/hostname/score failures and Google outages never invoke business services', async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  const h = await harness();
  t.after(() => h.app.close());
  for (const patch of [{ action: 'admin_login' }, { hostname: 'evil.example' }, { score: 0.1 }]) {
    globalThis.fetch = (async () => new Response(JSON.stringify({ success: true, action: 'contact_submit', hostname: 'localhost', score: 0.9,
      challenge_ts: new Date().toISOString(), ...patch }))) as typeof fetch;
    assert.equal((await h.post('/public/contact-requests', { ...contact, recaptcha_token: 'token' })).status, 403);
  }
  globalThis.fetch = (async () => { throw new Error('Google offline'); }) as typeof fetch;
  const unavailable = await h.post('/public/contact-requests', { ...contact, recaptcha_token: 'token' });
  assert.equal(unavailable.status, 503);
  assert.equal(unavailable.body.error?.code, 'RECAPTCHA_UNAVAILABLE');
  assert.deepEqual(h.writes, []);
});

test('input validation and the existing 100 KiB JSON limit run before business writes', async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  const h = await harness();
  t.after(() => h.app.close());
  globalThis.fetch = (async () => new Response(JSON.stringify({ success: true, action: 'contact_submit', hostname: 'localhost', score: 0.9,
    challenge_ts: new Date().toISOString() }))) as typeof fetch;
  assert.equal((await h.post('/public/contact-requests', { ...contact, message: 'x'.repeat(5001), recaptcha_token: 'token' })).status, 400);
  assert.equal((await h.post('/public/contact-requests', { ...contact, message: 'x'.repeat(110_000), recaptcha_token: 'token' })).status, 413);
  const malformed = await originalFetch(`${await h.app.getUrl()}/public/contact-requests`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"recaptcha_token":"private-test-token"'
  });
  assert.equal(malformed.status, 400);
  assert.doesNotMatch(await malformed.text(), /private-test-token/);
  assert.deepEqual(h.writes, []);
});

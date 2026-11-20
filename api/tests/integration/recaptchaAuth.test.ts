import 'reflect-metadata';
import { strict as assert } from 'node:assert';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { Module } from '@nestjs/common';
import { APP_GUARD, NestFactory } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import knex, { type Knex } from 'knex';
import * as bcrypt from 'bcryptjs';
import { createDatabaseConfig } from '../../src/config/database';
import { KnexService } from '../../src/db/knex.service';
import { AuthController } from '../../src/modules/auth/auth.controller';
import { AuthRepository } from '../../src/modules/auth/auth.repository';
import { AuthService } from '../../src/modules/auth/auth.service';
import { RecaptchaGuard } from '../../src/common/recaptcha/recaptcha.guard';
import { RecaptchaService } from '../../src/common/recaptcha/recaptcha.service';
import { RECAPTCHA_CONFIG, parseRecaptchaConfig } from '../../src/common/recaptcha/recaptcha.config';
import { ApiErrorFilter } from '../../src/common/errors/error.filter';
import { ApiResponseInterceptor } from '../../src/common/response/response.interceptor';
import { createValidationPipe } from '../../src/common/validation/validation';

class ExpectedRollback extends Error {}

test('HTTP login with real PostgreSQL keeps JWT/refresh/logout working and low scores never lock the account (rollback)', async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  const db = knex(createDatabaseConfig());
  try {
    await assert.rejects(db.transaction(async (trx) => {
      const email = `recaptcha-${randomUUID()}@example.com`;
      const id = randomUUID();
      await trx('admin_user').insert({ id, email, display_name: 'reCAPTCHA QA rollback', status: 'active',
        logic_user_id: 1_900_000_000 + Math.floor(Math.random() * 10_000_000),
        password_hash: await bcrypt.hash('QA-password-123!', 4) });
      const role = await trx('admin_role').where({ code: 'viewer', status: 'active' }).whereNull('deleted_at').first('id');
      assert.ok(role, 'An existing viewer role is required.');
      await trx('admin_user_role').insert({ admin_user_id: id, admin_role_id: role.id });
      const transactionDb = Object.assign(((table: string) => trx(table)) as unknown as Knex, {
        fn: trx.fn,
        transaction: (callback: (nested: Knex.Transaction) => Promise<unknown>) => trx.transaction(callback)
      });
      const connection = { db: transactionDb } as KnexService;
      @Module({
        imports: [ThrottlerModule.forRoot([{ ttl: 60000, limit: 1000 }])],
        controllers: [AuthController],
        providers: [AuthService, AuthRepository, RecaptchaService, RecaptchaGuard,
          { provide: KnexService, useValue: connection },
          { provide: APP_GUARD, useClass: ThrottlerGuard },
          { provide: RECAPTCHA_CONFIG, useValue: parseRecaptchaConfig({ NODE_ENV: 'test', RECAPTCHA_ENABLED: 'true',
            RECAPTCHA_SECRET_KEY: 'test-secret', RECAPTCHA_ALLOWED_HOSTNAMES: 'localhost' }) }]
      }) class TestModule {}
      const app = await NestFactory.create(TestModule, { logger: ['error'], abortOnError: false });
      app.useGlobalPipes(createValidationPipe());
      app.useGlobalFilters(new ApiErrorFilter('test'));
      app.useGlobalInterceptors(new ApiResponseInterceptor());
      await app.listen(0, '127.0.0.1');
      try {
        const base = await app.getUrl();
        const post = async (path: string, body: unknown) => {
          const response = await originalFetch(`${base}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
          return { status: response.status, body: await response.json() as { data: { access_token: string; refresh_token: string; roles: string[] }; error?: { code: string } } };
        };
        globalThis.fetch = (async (_url, init) => {
          const token = new URLSearchParams(String(init?.body)).get('response');
          return new Response(JSON.stringify({ success: true, action: 'admin_login', hostname: 'localhost',
            score: token === 'low' ? 0.1 : 0.9, challenge_ts: new Date().toISOString() }));
        }) as typeof fetch;
        const credentials = { email, password: 'QA-password-123!' };
        assert.equal((await post('/auth/login', credentials)).status, 403);
        assert.equal((await post('/auth/login', { ...credentials, recaptcha_token: 'low' })).status, 403);
        assert.equal((await trx('admin_user').where({ id }).first('status'))!.status, 'active');
        assert.equal(Number((await trx('admin_refresh_session').where({ admin_user_id: id }).count('* as count').first())!.count), 0);
        assert.equal((await post('/auth/login', { ...credentials, password: 'wrong', recaptcha_token: 'valid-wrong-password' })).status, 401);
        const login = await post('/auth/login', { ...credentials, recaptcha_token: 'valid' });
        assert.equal(login.status, 201);
        assert.deepEqual(login.body.data.roles, ['viewer']);
        const me = await originalFetch(`${base}/auth/me`, { headers: { Authorization: `Bearer ${login.body.data.access_token}` } });
        assert.equal(me.status, 200); // Authenticated routes need no CAPTCHA.
        const refresh = await post('/auth/refresh', { refresh_token: login.body.data.refresh_token });
        assert.equal(refresh.status, 201);
        assert.notEqual(refresh.body.data.refresh_token, login.body.data.refresh_token);
        assert.equal((await post('/auth/refresh', { refresh_token: login.body.data.refresh_token })).status, 401);
        assert.equal((await post('/auth/logout', { refresh_token: refresh.body.data.refresh_token })).status, 201);
        assert.equal((await post('/auth/refresh', { refresh_token: refresh.body.data.refresh_token })).status, 401);
      } finally { await app.close(); }
      throw new ExpectedRollback();
    }), ExpectedRollback);
  } finally { await db.destroy(); }
});

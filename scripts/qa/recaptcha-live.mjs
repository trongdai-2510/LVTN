// Opt-in verification against real Google, with no business mutation. Start the
// local API and production frontend/admin first. Never run against production.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const apiRequire = createRequire(new URL('../../api/package.json', import.meta.url));
const adminRequire = createRequire(new URL('../../admin/package.json', import.meta.url));
const { chromium } = adminRequire('@playwright/test');
process.chdir(fileURLToPath(new URL('../../api/', import.meta.url)));
const { getEnv } = apiRequire('./dist/config/env.js');
const { RecaptchaService } = apiRequire('./dist/common/recaptcha/recaptcha.service.js');
const env = getEnv();
assert.equal(env.recaptcha.enabled, true, 'Real verification requires RECAPTCHA_ENABLED=true.');

const browser = await chromium.launch({ channel: 'chrome', headless: true });
try {
  for (const [origin, path, action] of [
    ['http://localhost:3000', '/lien-he', 'contact_submit'],
    ['http://localhost:3000', '/lien-he', 'quotation_submit'],
    ['http://localhost:3001', '/admin/login', 'admin_login']
  ]) {
    const context = await browser.newContext();
    const page = await context.newPage();
    await page.route('**/public/site-views', (route) => route.fulfill({ json: { ok: true, data: {} } }));
    const response = await page.goto(`${origin}${path}`);
    assert.equal(response.status(), 200);
    const form = action === 'admin_login' ? page.locator('form') : page.locator('form').filter({ has: page.getByRole('heading', { name: 'Gửi yêu cầu', exact: true }) });
    await form.locator('input').first().focus();
    await page.waitForFunction(() => typeof window.grecaptcha?.execute === 'function', undefined, { timeout: 20_000 });
    const token = await page.evaluate(async (expectedAction) => {
      const script = document.getElementById('songthanh-recaptcha-v3');
      const key = new URL(script.src).searchParams.get('render');
      return new Promise((resolve, reject) => {
        window.grecaptcha.ready(() => window.grecaptcha.execute(key, { action: expectedAction }).then(resolve, reject));
      });
    }, action);
    assert.equal(typeof token, 'string');
    await new RecaptchaService(env.recaptcha).verify(token, action);
    console.log(`${action}: real Google token accepted (hostname/action/score/age checked).`);
    await assert.rejects(new RecaptchaService(env.recaptcha).verify(token, action), { code: 'RECAPTCHA_REJECTED' });
    console.log(`${action}: real token replay rejected.`);
    await context.close();
  }
} finally { await browser.close(); }

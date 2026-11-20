import { expect, test, type Page } from '@playwright/test';

async function protectFixtures(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.route('**/public/site-views', (route) => route.fulfill({ json: { ok: true, data: {} } }));
  await page.route('**/public/product-groups/*/view', (route) => route.fulfill({ json: { ok: true, data: {} } }));
  let scripts = 0;
  await page.route('https://www.google.com/recaptcha/api.js?*', async (route) => {
    scripts++;
    await route.fulfill({ contentType: 'application/javascript', body: `
      window.__recaptchaExecutions = [];
      window.grecaptcha = {
        ready: (cb) => cb(),
        execute: async (key, options) => {
          window.__recaptchaExecutions.push(options.action);
          return options.action + ':' + window.__recaptchaExecutions.length;
        }
      };` });
  });
  return { errors, scripts: () => scripts };
}

for (const width of [390, 1440]) {
  test(`contact preserves fields on rejection, creates fresh tokens, locks repeated submit (${width}px)`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    const fixture = await protectFixtures(page);
    const payloads: Array<Record<string, unknown>> = [];
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => { release = resolve; });
    await page.route('**/public/contact-requests', async (route) => {
      payloads.push(route.request().postDataJSON());
      if (payloads.length === 1) {
        await gate;
        await route.fulfill({ status: 403, json: { ok: false, error: { code: 'RECAPTCHA_REJECTED' } } });
      } else await route.fulfill({ status: 201, json: { ok: true, data: {} } });
    });
    await page.goto('http://localhost:3000/lien-he');
    const form = page.locator('form').filter({ has: page.getByRole('heading', { name: 'Gửi yêu cầu', exact: true }) });
    await expect(form).toBeVisible();
    expect(fixture.scripts()).toBe(0);
    await form.getByPlaceholder('Nguyễn Văn A').fill('Khách QA');
    await form.getByPlaceholder('0901 234 567').fill('0901234567');
    await form.getByPlaceholder('Tôi muốn nhận tư vấn cho...').fill('Giữ bản nháp');
    expect(await page.evaluate(() => (window as unknown as { __recaptchaExecutions?: string[] }).__recaptchaExecutions?.length ?? 0)).toBe(0);
    await form.getByRole('button', { name: 'Gửi yêu cầu', exact: true }).click();
    await expect.poll(() => payloads.length).toBe(1);
    await expect(form.getByRole('button', { name: 'Đang gửi...' })).toBeDisabled();
    // Dispatch the form event twice even while the visible button is disabled.
    await form.dispatchEvent('submit');
    await form.dispatchEvent('submit');
    expect(payloads).toHaveLength(1);
    release();
    await expect(form.getByRole('alert')).toContainText('Chưa thể xác minh');
    await expect(form.getByPlaceholder('Nguyễn Văn A')).toHaveValue('Khách QA');
    await expect(form.getByPlaceholder('Tôi muốn nhận tư vấn cho...')).toHaveValue('Giữ bản nháp');
    await form.getByRole('button', { name: 'Gửi yêu cầu', exact: true }).click();
    await expect(form.getByRole('heading', { name: 'Yêu cầu liên hệ đã được gửi thành công.' })).toBeVisible();
    expect(payloads.map((payload) => payload.recaptcha_token)).toEqual(['contact_submit:1', 'contact_submit:2']);
    expect(fixture.scripts()).toBe(1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    await page.screenshot({ path: `../tmp/recaptcha-browser/contact-${width}.png`, fullPage: false });
    expect(fixture.errors).toEqual([]);
  });
}

test('home quote form only executes on submit and retries after an upstream outage', async ({ page }) => {
  const fixture = await protectFixtures(page);
  const tokens: string[] = [];
  await page.route('**/public/quote-requests', async (route) => {
    tokens.push(route.request().postDataJSON().recaptcha_token);
    await route.fulfill(tokens.length === 1
      ? { status: 503, json: { ok: false, error: { code: 'RECAPTCHA_UNAVAILABLE' } } }
      : { status: 201, json: { ok: true, data: {} } });
  });
  await page.goto('http://localhost:3000');
  expect(fixture.scripts()).toBe(0);
  const form = page.locator('form').filter({ has: page.getByRole('button', { name: 'Gửi yêu cầu ngay' }) });
  await form.getByRole('textbox', { name: 'Họ và tên', exact: true }).fill('Khách báo giá QA');
  await form.getByRole('textbox', { name: 'Số điện thoại', exact: true }).fill('0901234567');
  await form.getByRole('textbox', { name: 'Email', exact: true }).fill('qa@example.com');
  await form.getByRole('button', { name: 'Gửi yêu cầu ngay' }).click();
  await expect(form.getByRole('alert')).toContainText('Dịch vụ xác minh đang bận');
  await expect(form.getByRole('textbox', { name: 'Email', exact: true })).toHaveValue('qa@example.com');
  await form.getByRole('button', { name: 'Gửi yêu cầu ngay' }).click();
  await expect(form.getByRole('heading', { name: 'Yêu cầu tư vấn đã được gửi thành công.' })).toBeVisible();
  expect(tokens).toEqual(['quotation_submit:1', 'quotation_submit:2']);
  expect(fixture.errors).toEqual([]);
});

test('product quote modal retains items/fields and sends a fresh token on retry', async ({ page }) => {
  const fixture = await protectFixtures(page);
  await page.addInitScript(() => {
    sessionStorage.setItem('song-thanh:quote-request-items', JSON.stringify([
      { product_group_id: '00000000-0000-4000-8000-000000000001', product_name: 'Sản phẩm QA', quantity: 2 }
    ]));
  });
  const tokens: string[] = [];
  await page.route('**/public/quote-requests', async (route) => {
    const payload = route.request().postDataJSON();
    tokens.push(payload.recaptcha_token);
    expect(payload.items[0].quantity).toBe(2);
    await route.fulfill(tokens.length === 1
      ? { status: 403, json: { ok: false, error: { code: 'RECAPTCHA_REJECTED' } } }
      : { status: 201, json: { ok: true, data: {} } });
  });
  await page.goto('http://localhost:3000/lien-he');
  await page.getByRole('button', { name: /Liên hệ Song Thanh, 1 sản phẩm/ }).click();
  await page.getByRole('button', { name: /Danh sách yêu cầu/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Danh sách yêu cầu' });
  await dialog.getByRole('textbox', { name: 'Họ và tên' }).fill('Khách QA');
  await dialog.getByRole('textbox', { name: 'Số điện thoại' }).fill('0901234567');
  await dialog.getByRole('textbox', { name: 'Email', exact: true }).fill('qa@example.com');
  await dialog.getByRole('button', { name: 'Gửi yêu cầu', exact: true }).click();
  await expect(dialog.getByRole('alert')).toContainText('Chưa thể xác minh');
  await expect(dialog.getByText('Sản phẩm QA', { exact: true })).toBeVisible();
  await expect(dialog.getByRole('textbox', { name: 'Email', exact: true })).toHaveValue('qa@example.com');
  await dialog.getByRole('button', { name: 'Gửi yêu cầu', exact: true }).click();
  await expect(dialog.getByRole('heading', { name: 'Yêu cầu đã được ghi nhận.' })).toBeVisible();
  expect(tokens).toEqual(['quotation_submit:1', 'quotation_submit:2']);
  expect(fixture.scripts()).toBe(1);
  expect(fixture.errors).toEqual([]);
});

test('admin rejects low-score login without losing credentials and permits retry, mobile and keyboard', async ({ page }) => {
  const fixture = await protectFixtures(page);
  const tokens: string[] = [];
  await page.route('**/auth/login', async (route) => {
    tokens.push(route.request().postDataJSON().recaptcha_token);
    await route.fulfill(tokens.length === 1
      ? { status: 403, json: { ok: false, error: { code: 'RECAPTCHA_REJECTED' } } }
      : { status: 401, json: { ok: false, error: { code: 'AUTH_INVALID_CREDENTIALS' } } });
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('http://localhost:3001/admin/login');
  await page.getByRole('textbox', { name: 'Email', exact: true }).fill('qa@example.com');
  await page.getByLabel('Mật khẩu', { exact: true }).fill('qa-password');
  await page.getByLabel('Mật khẩu', { exact: true }).press('Enter');
  await expect(page.locator('form').getByRole('alert')).toContainText('tài khoản của bạn không bị khóa');
  await expect(page.getByLabel('Mật khẩu', { exact: true })).toHaveValue('qa-password');
  await page.getByRole('button', { name: 'Đăng nhập', exact: true }).click();
  await expect(page.locator('form').getByRole('alert')).toContainText('Email hoặc mật khẩu không đúng');
  expect(tokens).toEqual(['admin_login:1', 'admin_login:2']);
  expect(fixture.scripts()).toBe(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.screenshot({ path: '../tmp/recaptcha-browser/admin-mobile.png', fullPage: true });
  expect(fixture.errors).toEqual([]);
});

test('script failures are recoverable without sending unverified payloads', async ({ page }) => {
  const fixture = await protectFixtures(page);
  let loads = 0;
  let allowScript = false;
  await page.route('https://www.google.com/recaptcha/api.js?*', async (route) => {
    loads++;
    if (!allowScript) return route.abort();
    return route.fallback();
  });
  let posts = 0;
  await page.route('**/public/contact-requests', async (route) => {
    posts++;
    await route.fulfill({ status: 201, json: { ok: true, data: {} } });
  });
  await page.goto('http://localhost:3000/lien-he');
  const form = page.locator('form').filter({ has: page.getByRole('heading', { name: 'Gửi yêu cầu', exact: true }) });
  await form.locator('[name="full_name"]').fill('QA');
  await form.locator('[name="phone"]').fill('0901234567');
  await form.locator('[name="message"]').fill('Retry loader');
  await form.getByRole('button', { name: 'Gửi yêu cầu', exact: true }).click();
  await expect(form.getByRole('alert')).toContainText('Chưa thể tải xác minh');
  expect(posts).toBe(0);
  await expect(form.locator('[name="message"]')).toHaveValue('Retry loader');
  allowScript = true;
  await form.getByRole('button', { name: 'Gửi yêu cầu', exact: true }).click();
  await expect(form.getByRole('heading', { name: 'Yêu cầu liên hệ đã được gửi thành công.' })).toBeVisible();
  expect(posts).toBe(1);
  expect(loads).toBeGreaterThanOrEqual(2);
  expect(fixture.errors).toEqual([]);
});

test('admin successful login keeps the existing session and return-to navigation', async ({ page }) => {
  const fixture = await protectFixtures(page);
  const user = { id: 'qa-user', email: 'qa@example.com', display_name: 'QA', status: 'active' };
  const access = { user, roles: ['viewer'], permissions: [] };
  await page.route('**/auth/login', async (route) => {
    expect(route.request().postDataJSON().recaptcha_token).toBe('admin_login:1');
    await route.fulfill({ json: { ok: true, data: { ...access, access_token: 'qa-access-token', refresh_token: 'qa-refresh-token' } } });
  });
  await page.route('**/auth/me', (route) => route.fulfill({ json: { ok: true, data: access } }));
  await page.goto('http://localhost:3001/admin/login?returnTo=%2Fdashboard');
  await page.getByRole('textbox', { name: 'Email', exact: true }).fill(user.email);
  await page.getByLabel('Mật khẩu', { exact: true }).fill('qa-password');
  await page.getByRole('button', { name: 'Đăng nhập', exact: true }).click();
  await expect(page).toHaveURL('http://localhost:3001/admin/dashboard');
  await expect(page.getByRole('button', { name: 'Đăng nhập', exact: true })).toHaveCount(0);
  expect(fixture.scripts()).toBe(1);
  expect(fixture.errors).toEqual([]);
});

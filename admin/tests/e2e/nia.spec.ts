import { test, expect, type APIRequestContext } from '@playwright/test';
import { getQaAuth } from './qaAuth';
import { resolve } from 'node:path';
import { createRequire } from 'node:module';
import { openNiaAction, pickNiaRecord } from './niaUi';

const api = process.env.API_BASE_URL!;
async function envelope<T>(request: APIRequestContext, path: string, method: 'GET' | 'POST' = 'GET', data?: unknown): Promise<T> {
  const auth = await getQaAuth(request, api);
  const response = await request.fetch(`${api}${path}`, { method, headers: { Authorization: `Bearer ${auth.access_token}` }, data });
  expect(response.ok(), `${method} ${path}: ${response.status()}`).toBeTruthy();
  return (await response.json()).data as T;
}
test.beforeEach(async ({ page, request }) => {
  const auth = await getQaAuth(request, api);
  await page.addInitScript((value) => {
    sessionStorage.setItem('song-thanh-admin-auth', JSON.stringify({ accessToken: value.access_token, refreshToken: value.refresh_token, user: value.user, permissions: value.permissions, roles: value.roles }));
  }, auth);
});

test('NIA mock: real tools, persisted history, feedback, sources and zero external AI browser requests', async ({ page }) => {
  const external: string[] = [];
  const errors: string[] = [];
  page.on('request', (request) => { if (/api\.(openai|anthropic)|generativelanguage|\/embeddings|\/rerank/.test(request.url())) external.push(request.url()); });
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/admin/nia');
  await expect(page.getByRole('heading', { name: 'NIA', exact: true })).toBeVisible();
  await expect(page.getByText('Sẵn sàng', { exact: true })).toBeVisible();
  await page.getByLabel('Nội dung cần hỗ trợ').fill('Tìm sản phẩm QA NIA không tồn tại');
  await page.getByRole('button', { name: 'Gửi NIA', exact: true }).click();
  await expect(page.getByText('Mock NIA đã đọc dữ liệu', { exact: false })).toBeVisible();
  await expect(page.getByText('Nguồn tham khảo (1)', { exact: true })).toHaveCount(1);
  await expect(page.getByLabel('Nội dung cần hỗ trợ')).toHaveValue('');
  await page.getByRole('button', { name: 'Câu trả lời hữu ích', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Đã lưu phản hồi' })).toBeVisible();
  await page.reload();
  await expect(page.getByLabel('Lịch sử công việc').getByText('Tìm sản phẩm QA NIA không tồn tại', { exact: true })).toBeVisible();
  await expect(page.getByText('Nguồn tham khảo (1)', { exact: true })).toBeVisible();
  await openNiaAction(page, 'Tra cứu');
  await page.getByLabel('Bạn muốn tìm gì?', { exact: true }).selectOption('navigation_find');
  await page.getByRole('dialog', { name: 'Tra cứu dữ liệu' }).getByRole('button', { name: 'Tra cứu', exact: true }).click();
  await expect(page.getByText('Tìm chức năng quản trị', { exact: true }).first()).toBeVisible();
  await page.screenshot({ path: resolve('../tmp/nia-qa/nia-desktop.png'), fullPage: true });
  expect(external).toEqual([]);
  expect(errors).toEqual([]);
});

test('NIA confirm: public contact → real preview → one committed note, retained after reload', async ({ page, request }) => {
  const fullName = `QA NIA E2E ${Date.now()}`;
  const publicResponse = await request.post(`${api}/public/contact-requests`, { data: { full_name: fullName, phone: '0901234567', email: `nia-${Date.now()}@qa.invalid`, message: 'QA NIA E2E contact', source_page: '/qa/nia' } });
  expect(publicResponse.ok()).toBeTruthy();
  const result = (await publicResponse.json()).data;
  const contactId = result.contact_request.id as string;
  const note = `NIA E2E ghi chú ${Date.now()}`;
  await page.goto('/admin/nia');
  await expect(page.getByText('Sẵn sàng', { exact: true })).toBeVisible();
  await openNiaAction(page, 'Cập nhật');
  await page.getByLabel('Nội dung cần cập nhật', { exact: true }).selectOption('contact');
  await pickNiaRecord(page, fullName);
  await page.getByLabel('Nội dung mới', { exact: true }).fill(note);
  await page.getByRole('button', { name: 'Xem trước thay đổi', exact: true }).click();
  const proposal = page.getByRole('article', { name: 'Đề xuất thay đổi' });
  await expect(proposal.getByRole('heading', { name: 'Xem trước thay đổi' })).toBeVisible();
  const before = await envelope<{ internal_notes: { note_text: string }[] }>(request, `/song-thanh/contacts/${contactId}`);
  expect(before.internal_notes.some((item) => item.note_text === note)).toBeFalsy();
  await proposal.getByRole('button', { name: 'Xác nhận thay đổi' }).click();
  await expect(proposal.getByText('Đã lưu',{exact:true})).toBeVisible();
  const after = await envelope<{ internal_notes: { note_text: string }[] }>(request, `/song-thanh/contacts/${contactId}`);
  expect(after.internal_notes.filter((item) => item.note_text === note)).toHaveLength(1);
  await page.reload();
  await expect(page.getByRole('article', { name: 'Đề xuất thay đổi' }).getByText(note, { exact: true })).toBeVisible();
});

test('NIA conflict: changed business record rejects stale preview and keeps unsaved input', async ({ page, request }) => {
  const fullName = `QA NIA stale ${Date.now()}`;
  const created = await request.post(`${api}/public/contact-requests`, { data: { full_name: fullName, phone: '0901234567', message: 'QA stale proposal' } });
  expect(created.ok()).toBeTruthy();
  const id = (await created.json()).data.contact_request.id as string;
  await page.goto('/admin/nia');
  await expect(page.getByText('Sẵn sàng', { exact: true })).toBeVisible();
  await openNiaAction(page, 'Cập nhật');
  await page.getByLabel('Nội dung cần cập nhật', { exact: true }).selectOption('contact');
  await pickNiaRecord(page, fullName);
  await page.getByLabel('Nội dung mới').fill('Ghi chú còn giữ khi conflict');
  await page.getByRole('button', { name: 'Xem trước thay đổi' }).click();
  await expect(page.getByRole('heading', { name: 'Xem trước thay đổi' })).toBeVisible();
  const auth = await getQaAuth(request, api);
  const headers = { Authorization: `Bearer ${auth.access_token}` };
  const detail = (await (await request.get(`${api}/song-thanh/contacts/${id}`, { headers })).json()).data.contact;
  const changed = await request.put(`${api}/song-thanh/contacts/${id}/status`, { headers, data: { status: 'in_progress', expected_version: detail.version } });
  expect(changed.ok()).toBeTruthy();
  await page.getByRole('button', { name: 'Xác nhận thay đổi' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'Dữ liệu đã thay đổi' })).toBeVisible();
  await openNiaAction(page, 'Cập nhật');
  await expect(page.getByLabel('Nội dung mới')).toHaveValue('Ghi chú còn giữ khi conflict');
});

test('NIA API rejects unauthenticated access and unknown tools; reports mock-only zero usage', async ({ request }) => {
  expect((await request.get(`${api}/song-thanh/nia/conversations`)).status()).toBe(401);
  const health = await envelope<{ provider: string; live_requests_enabled: boolean; live_verified: boolean }>(request, '/song-thanh/nia/health');
  expect(health).toMatchObject({ provider: 'openai', live_requests_enabled: true, live_verified: false });
  const conversation = await envelope<{ id: string }>(request, '/song-thanh/nia/conversations', 'POST', { title: 'QA API E2E' });
  const auth = await getQaAuth(request, api);
  const unknown = await request.post(`${api}/song-thanh/nia/conversations/${conversation.id}/tools`, { headers: { Authorization: `Bearer ${auth.access_token}` }, data: { name: 'execute_sql', arguments: { sql: 'SELECT * FROM admin_user' } } });
  expect(unknown.status()).toBe(400);
  const usage = await envelope<{ input_tokens: number; output_tokens: number }>(request, '/song-thanh/nia/usage');
  expect(usage.input_tokens + usage.output_tokens).toBe(0);
});

test('NIA quote evidence links/selects the parent request ID instead of a line item ID', async ({ page, request }) => {
  const published = await request.get(`${api}/public/product-groups?page_size=1`);
  expect(published.ok()).toBeTruthy();
  const groups = (await published.json()).data as { items: { id: string }[] };
  expect(groups.items.length).toBe(1);
  const fullName = `QA NIA parent ${Date.now()}`;
  const submitted = await request.post(`${api}/public/quote-requests`, { data: { full_name: fullName, phone: '0901234567', email: `nia-parent-${Date.now()}@qa.invalid`, items: [{ product_group_id: groups.items[0].id, quantity: 2 }] } });
  expect(submitted.ok()).toBeTruthy();
  const quoteId = (await submitted.json()).data.quote_request.id as string;
  await page.goto('/admin/nia');
  await expect(page.getByText('Sẵn sàng', { exact: true })).toBeVisible();
  await openNiaAction(page, 'Tra cứu');
  await page.getByLabel('Bạn muốn tìm gì?', { exact: true }).selectOption('quote_items');
  await pickNiaRecord(page, fullName);
  await page.getByRole('dialog', { name: 'Tra cứu dữ liệu' }).getByRole('button', { name: 'Tra cứu', exact: true }).click();
  await page.getByText('Nguồn tham khảo (1)', { exact: true }).click();
  await expect(page.getByRole('link', { name: fullName, exact: true })).toHaveAttribute('href', `/admin/quotes/${quoteId}`);
  await page.getByRole('button', { name: `Cập nhật ${fullName}`, exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Soạn thay đổi' }).getByText(fullName, { exact: true })).toBeVisible();
  await expect(page.getByLabel('Nội dung cần cập nhật', { exact: true })).toHaveValue('quote');
  // UI boundary fixture: PostgreSQL revocation is independently tested in nia.test.ts.
  // Even a contradictory cached UI response must not reveal a revoked module.
  const auth = await getQaAuth(request, api);
  await page.route('**/auth/me', (route) => route.fulfill({ json: { ok: true, data: { user: auth.user, roles: auth.roles, permissions: auth.permissions.filter((code) => !code.startsWith('quote.') && !code.startsWith('quote_note.')) } } }));
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(page.getByRole('link', { name: fullName, exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Xem trước thay đổi', exact: true })).toBeDisabled();
});

test('NIA mobile launcher: keyboard close restores focus, shared history and no horizontal overflow', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/admin/dashboard');
  const launcher = page.getByRole('button', { name: 'Hỏi NIA', exact: true });
  await launcher.click();
  const dialog = page.getByRole('dialog', { name: 'NIA hỗ trợ nhanh' });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Trao đổi', exact: true }).click();
  await expect(dialog.getByLabel('Nội dung cần hỗ trợ')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.screenshot({ path: resolve('../tmp/nia-qa/nia-mobile.png'), fullPage: true });
  await page.keyboard.press('Escape');
  await expect(dialog).not.toBeVisible();
  await expect(launcher).toBeFocused();
});

test('NIA UI shows an actionable API error instead of claiming success', async ({ page }) => {
  await page.route('**/song-thanh/nia/conversations', (route) => route.fulfill({ status: 503, json: { ok: false, error: { code: 'QA_OFFLINE', message: 'Mất kết nối thử nghiệm. Hãy thử lại.' } } }));
  await page.goto('/admin/nia');
  const alert = page.getByRole('region', { name: 'Không gian NIA', exact: true }).getByRole('alert');
  await expect(alert).toBeVisible();
  await expect(alert).not.toContainText('QA_OFFLINE');
  await expect(page.getByLabel('Nội dung cần hỗ trợ')).toBeVisible();
});

test('NIA retries a terminal provider failure as new work while retaining the question', async ({ page }) => {
  // UI failure fixture only; real provider faults and failed DB writes are covered in PostgreSQL integration.
  const keys: string[] = [];
  await page.route('**/song-thanh/nia/conversations/*/messages', async (route) => {
    keys.push(route.request().postDataJSON().request_key);
    if (keys.length === 1) await route.fulfill({ json: { ok: true, data: { status: 'failed', workflow_id: '91000000-0000-4000-8000-000000000001' } } });
    else await route.continue();
  });
  await page.goto('/admin/nia');
  const question = page.getByLabel('Nội dung cần hỗ trợ');
  await question.fill('Hướng dẫn màn hình sản phẩm');
  const send = page.getByRole('button', { name: 'Gửi NIA', exact: true });
  await send.click();
  await expect(question).toHaveValue('');
  await question.fill('Hướng dẫn màn hình sản phẩm');
  await expect(send).toBeEnabled();
  await send.click();
  await expect(question).toHaveValue('');
  expect(keys).toHaveLength(2);
  expect(keys[1]).not.toBe(keys[0]);
  await expect(page.getByText('Phản hồi thử nghiệm', { exact: true })).toBeVisible();
});

test('media: upload sends no automatic AI job; explicit mock analysis is queued and preserves revisions', async ({ page, request }) => {
  const aiPosts: string[] = [];
  page.on('request', (incoming) => { if (incoming.method() === 'POST' && /analysis-jobs|analyze-local/.test(incoming.url())) aiPosts.push(incoming.url()); });
  await page.goto('/admin/media');
  const filename = `qa-nia-media-${Date.now()}.png`;
  const sharp: typeof import('sharp').default = createRequire(resolve('../api/package.json'))('sharp');
  const fixture = await sharp({ create: { width: 4, height: 4, channels: 3, background: { r: 255, g: 255, b: 255 } } }).png().toBuffer();
  const uploaded = page.waitForResponse((response) => response.request().method() === 'POST' && response.url() === `${api}/song-thanh/files/upload`);
  const created = page.waitForResponse((response) => response.request().method() === 'POST' && response.url() === `${api}/song-thanh/media-batches`);
  await page.getByLabel('Chọn ảnh hoặc PDF', { exact: true }).setInputFiles({ name: filename, mimeType: 'image/png', buffer: fixture });
  expect((await uploaded).ok()).toBeTruthy();
  const batchId = (await (await created).json()).data.batch.id as string;
  await expect(page.getByRole('region', { name: 'Kiểm tra và gán tệp', exact: true })).toBeVisible();
  expect(aiPosts).toEqual([]);
  const queued = await envelope<{ items: unknown[] }>(request, `/song-thanh/media-batches/${batchId}/analysis-jobs`);
  expect(queued.items).toEqual([]);
  const inspect = page.getByRole('button', { name: /^Xem và sửa qa-nia-media-/ });
  const itemDialog = page.getByRole('dialog', { name: /^Kiểm tra tệp:/ });
  await inspect.click();
  await itemDialog.getByRole('button', { name: 'AI đọc tệp này', exact: true }).click();
  await itemDialog.getByRole('button', { name: 'Đóng', exact: true }).click();
  const jobs = page.getByRole('region', { name: 'Tiến trình đọc tệp' });
  await expect(jobs.getByText('AI đã đọc 1 tệp', { exact: true })).toBeVisible();
  const detail = await envelope<{ items: { id: string; local_analysis: { model: string } }[] }>(request, `/song-thanh/media-batches/${batchId}`);
  expect(detail.items[0].local_analysis.model).toBe('qa-fixture-model');
  const path = `/song-thanh/media-batches/${batchId}/items/${detail.items[0].id}/analysis-history`;
  expect((await envelope<{ items: unknown[] }>(request, path)).items).toHaveLength(1);
  await inspect.click();
  await itemDialog.getByRole('button', { name: 'AI đọc tệp này', exact: true }).click();
  await itemDialog.getByRole('button', { name: 'Đóng', exact: true }).click();
  await expect.poll(async () => (await envelope<{ items: unknown[] }>(request, path)).items.length).toBe(2);
  expect(aiPosts).toHaveLength(2);
});

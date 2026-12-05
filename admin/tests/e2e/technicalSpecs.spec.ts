import { test, expect, type APIRequestContext } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { getQaAuth,loginQaActor, type QaAuth } from './qaAuth';

const api = process.env.API_BASE_URL!;
const root = `${api}/song-thanh/technical-specs`;
function headers(auth: QaAuth) { return { Authorization: `Bearer ${auth.access_token}` }; }
function stored(auth: QaAuth) { return { accessToken: auth.access_token, refreshToken: auth.refresh_token, user: auth.user, roles: auth.roles, permissions: auth.permissions }; }
async function editorLogin(request: APIRequestContext, admin: QaAuth) {
  const roles = await request.get(`${api}/song-thanh/admin-users?page_size=1`, { headers: headers(admin) });
  const role = (await roles.json()).data.available_roles.find((item: { code: string }) => item.code === 'product_admin');
  expect(role).toBeTruthy();
  const email = `technical-${randomUUID()}@qa.invalid`; const password = `Fixture!${randomUUID()}`;
  expect((await request.post(`${api}/song-thanh/admin-users`, { headers: headers(admin), data: { display_name: 'QA Technical Editor', email, temporary_password: password, role_ids: [role.id] } })).status()).toBe(201);
  const login = await loginQaActor(request,api,email,password); expect(login.ok()).toBeTruthy();
  return (await login.json()).data as QaAuth;
}

test('technical rules and source verification remain separate; source edits and rule reactivation invalidate verification', async ({ page, browser, request }) => {
  const admin = await getQaAuth(request, api); const editor = await editorLogin(request, admin);
  const groups = await request.get(`${api}/song-thanh/product-groups?page_size=1`, { headers: headers(admin) });
  const group = (await groups.json()).data.items[0]; expect(group.id).toBeTruthy();
  const code = `QA-TECH-${randomUUID()}`;
  const created = await request.post(`${api}/song-thanh/product-variants`, { headers: headers(admin), data: { product_group_id: group.id, model_code: code, external_code: code, variant_name: 'QA technical isolated model', public_price_mode: 'contact_for_quote' } });
  expect(created.status()).toBe(201);
  const variant = (await created.json()).data.product_variant; expect(variant.id).toBeTruthy();
  const added = await request.post(`${api}/song-thanh/product-variants/${variant.id}/attributes`, { headers: headers(admin), data: { attribute_name: 'Thông số QA nguồn', attribute_value: '100' } });
  expect(added.status()).toBe(201);
  const read = async () => { const response = await request.get(`${root}/variants/${variant.id}`, { headers: headers(admin) }); expect(response.ok()).toBeTruthy(); return (await response.json()).data; };
  let fact = (await read()).facts.find((row: { source: { label: string } }) => row.source.label === 'Thông số QA nguồn');
  expect(fact.status).toBe('unknown'); expect(fact.parsed.quantity).toBeNull();
  const denied = await request.post(`${root}/variants/${variant.id}/reviews`, { headers: headers(editor), data: { source_kind: fact.source.kind, source_id: fact.source.id, expected_review_key: fact.review_key, decision: 'verified', request_key: randomUUID() } });
  expect(denied.status()).toBe(403);
  await page.addInitScript((auth) => sessionStorage.setItem('song-thanh-admin-auth', JSON.stringify(auth)), stored(editor));
  await page.goto(`/admin/product-variants/${variant.id}`);
  await page.locator('summary').filter({ hasText: /^Thông số kỹ thuật có kiểm chứng$/ }).click();
  const panel = page.getByRole('region', { name: 'Thông số kỹ thuật có kiểm chứng' });
  const raw = panel.getByRole('article', { name: 'Nguồn Thông số QA nguồn', exact: true });
  await expect(raw.getByText('Chưa rõ nghĩa', { exact: true })).toBeVisible();
  await expect(raw.getByText('Kiểm chứng nguồn này', { exact: true })).toHaveCount(0);
  await panel.locator('summary').filter({ hasText: /^Quy tắc tên gọi và đơn vị theo phạm vi$/ }).click();
  const draft = panel.getByRole('group', { name: 'Đề xuất quy tắc thông số' });
  await draft.getByLabel('Nguồn mẫu', { exact: true }).selectOption(`${fact.source.kind}:${fact.source.id}`);
  await draft.getByLabel('Đại lượng chuẩn', { exact: true }).selectOption('active_power');
  await draft.getByLabel('Đơn vị khi nguồn thiếu', { exact: true }).selectOption('W');
  await draft.getByLabel('Giới hạn áp dụng', { exact: true }).selectOption('category');
  await draft.getByRole('button', { name: 'Gửi quy tắc chờ duyệt', exact: true }).click();
  const proposal = panel.getByRole('article', { name: 'Quy tắc Thông số QA nguồn phiên bản 1', exact: true });
  await expect(proposal.getByText('Thông số QA nguồn · Phiên bản 1 · Chờ duyệt', { exact: true })).toBeVisible();
  await expect(proposal.getByRole('button', { name: 'Duyệt quy tắc theo bản đối chiếu', exact: true })).toHaveCount(0);
  expect((await read()).facts.find((row: { source: { id: string } }) => row.source.id === fact.source.id).status).toBe('unknown');

  const context = await browser.newContext({ baseURL: process.env.ADMIN_BASE_URL });
  try {
    await context.addInitScript((auth) => sessionStorage.setItem('song-thanh-admin-auth', JSON.stringify(auth)), stored(admin));
    const reviewer = await context.newPage(); await reviewer.goto(`/admin/product-variants/${variant.id}`);
    await reviewer.locator('summary').filter({ hasText: /^Thông số kỹ thuật có kiểm chứng$/ }).click();
    const reviewPanel = reviewer.getByRole('region', { name: 'Thông số kỹ thuật có kiểm chứng' });
    await reviewPanel.locator('summary').filter({ hasText: /^Quy tắc tên gọi và đơn vị theo phạm vi$/ }).click();
    const rule = reviewPanel.getByRole('article', { name: 'Quy tắc Thông số QA nguồn phiên bản 1', exact: true });
    await rule.getByLabel('Đối chiếu nguồn mẫu', { exact: true }).selectOption(`${fact.source.kind}:${fact.source.id}`);
    await rule.getByRole('button', { name: 'Xem diễn giải quy tắc', exact: true }).click();
    await expect(rule.getByText('Nếu duyệt: 100 W', { exact: true })).toBeVisible();
    await expect(rule.getByText('Đây là bản xem trước quy tắc, chưa xác minh nguồn.', { exact: true })).toBeVisible();
    await rule.getByRole('button', { name: 'Duyệt quy tắc theo bản đối chiếu', exact: true }).click();
    await reviewer.getByRole('button', { name: 'Xác nhận xử lý quy tắc', exact: true }).click();
    const source = reviewPanel.getByRole('article', { name: 'Nguồn Thông số QA nguồn', exact: true });
    await expect(source.getByText('Ứng viên — chưa xác minh', { exact: true })).toBeVisible();
    await source.locator('summary').filter({ hasText: 'Kiểm chứng nguồn này' }).click();
    await source.getByRole('checkbox').check();
    await source.getByRole('button', { name: 'Xác minh nguồn', exact: true }).click();
    await reviewer.getByRole('button', { name: 'Xác nhận xác minh nguồn', exact: true }).click();
    await expect(source.getByText('Đã xác minh', { exact: true })).toBeVisible();
    await reviewPanel.screenshot({ path: resolve('../tmp/nia-qa/technical-facts-desktop.png') });
    const before = (await read()).facts.find((row: { source: { id: string } }) => row.source.id === fact.source.id);
    expect(before.status).toBe('verified');
    const changed = await request.put(`${api}/song-thanh/product-variants/${variant.id}/attributes/${fact.source.id}`, { headers: headers(admin), data: { attribute_value: '125' } });
    expect(changed.ok()).toBeTruthy();
    await reviewPanel.getByRole('button', { name: 'Đọc lại nguồn kỹ thuật', exact: true }).click();
    await expect(source.getByText('Nguồn thay đổi — cần xác minh lại', { exact: true })).toBeVisible();
    await source.locator('summary').click(); await expect(source.getByRole('checkbox')).not.toBeChecked();
    expect((await request.post(`${root}/variants/${variant.id}/reviews`, { headers: headers(admin), data: { source_kind: before.source.kind, source_id: before.source.id, expected_review_key: before.review_key, decision: 'verified', request_key: randomUUID() } })).status()).toBe(409);
    await source.getByRole('checkbox').check(); await source.getByRole('button', { name: 'Xác minh nguồn', exact: true }).click();
    await reviewer.getByRole('button', { name: 'Xác nhận xác minh nguồn', exact: true }).click();
    await expect(source.getByText('Đã xác minh', { exact: true })).toBeVisible();
    // Refresh preserves the open rule disclosure while replacing source review keys.
    await rule.getByRole('button', { name: 'Tắt quy tắc', exact: true }).click();
    await reviewer.getByRole('button', { name: 'Xác nhận xử lý quy tắc', exact: true }).click();
    await expect(source.getByText('Nguồn thay đổi — cần xác minh lại', { exact: true })).toBeVisible();
    await rule.getByRole('button', { name: 'Bật lại quy tắc', exact: true }).click();
    await reviewer.getByRole('button', { name: 'Xác nhận xử lý quy tắc', exact: true }).click();
    await expect(source.getByText('Nguồn thay đổi — cần xác minh lại', { exact: true })).toBeVisible();
    fact = (await read()).facts.find((row: { source: { id: string } }) => row.source.id === fact.source.id);
    expect(fact.parsed.quantity.min).toBe(125); expect(fact.status).toBe('stale');
    await reviewer.setViewportSize({ width: 320, height: 780 });
    expect(await reviewer.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await reviewPanel.screenshot({ path: resolve('../tmp/nia-qa/technical-facts-mobile.png') });
  } finally { await context.close(); }
});

test('technical HTTP rejects unauthenticated, invalid and forged review input before business mutation', async ({ request }) => {
  const admin = await getQaAuth(request, api);
  expect((await request.get(`${root}/catalog`)).status()).toBe(401);
  expect((await request.get(`${root}/variants/not-an-id`, { headers: headers(admin) })).status()).toBe(400);
  const result = await request.get(`${api}/song-thanh/product-variants?page_size=1`, { headers: headers(admin) });
  const variant = (await result.json()).data.items[0]; expect(variant.id).toBeTruthy();
  // Global whitelist strips injected actor/role fields; they never grant authority or change source ownership.
  expect((await request.post(`${root}/variants/${variant.id}/reviews`, { headers: headers(admin), data: { source_kind: 'variant_attribute', source_id: randomUUID(), expected_review_key: '0'.repeat(64), decision: 'verified', request_key: randomUUID(), reviewer_id: admin.user.id, role: 'super_admin' } })).status()).toBe(404);
  expect((await request.post(`${root}/variants/${variant.id}/reviews`, { headers: headers(admin), data: { source_kind: 'variant_attribute', source_id: randomUUID(), expected_review_key: '0'.repeat(64), decision: 'verified', request_key: randomUUID() } })).status()).toBe(404);
});

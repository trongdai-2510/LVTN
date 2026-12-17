import { test, expect, type Page, type APIRequestContext, type APIResponse } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { getQaAuth, loginQaActor, type QaAuth } from './qaAuth';
const api = process.env.API_BASE_URL!,
  base = api + '/song-thanh',
  report = base + '/care-report',
  month = new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 7);
const auth = (actor: QaAuth) => ({ Authorization: 'Bearer ' + actor.access_token });
async function data(r: APIResponse) {
  expect(r.ok(), r.status() + ' ' + (r.ok() ? '' : (await r.text()).slice(0, 250))).toBeTruthy();
  return (await r.json()).data;
}
async function login(page: Page, actor: QaAuth) {
  await page.addInitScript(
    (a) =>
      sessionStorage.setItem(
        'song-thanh-admin-auth',
        JSON.stringify({
          accessToken: a.access_token,
          refreshToken: a.refresh_token,
          user: a.user,
          roles: a.roles,
          permissions: a.permissions,
        }),
      ),
    actor,
  );
}
async function employee(request: APIRequestContext, admin: QaAuth, code: string) {
  const headers = auth(admin);
  const roles = await data(await request.get(base + '/admin-roles', { headers }));
  const role = roles.items.find((r: { code: string }) => r.code === code);
  expect(role).toBeTruthy();
  const email = randomUUID() + '@qa.invalid',
    password = 'Fixture!' + randomUUID(),
    name = 'QA ' + code + ' ' + randomUUID().slice(0, 6);
  await data(
    await request.post(base + '/admin-users', {
      headers,
      data: { email, display_name: name, temporary_password: password, role_ids: [role.id] },
    }),
  );
  const actor = (await data(await loginQaActor(request, api, email, password))) as QaAuth;
  expect(actor.roles).toContain(code);
  return { actor, email, name };
}
for (const code of ['viewer', 'product_admin', 'content_admin']) {
  test(code + ' cannot open sales results or publish evaluations', async ({ page, request }) => {
    const admin = await getQaAuth(request, api),
      { actor } = await employee(request, admin, code);
    const headers = auth(actor);
    expect((await request.get(report + '?month=' + month, { headers })).status()).toBe(403);
    expect(
      (
        await request.post(report + '/reviews', {
          headers,
          data: { month, revision: 0, staff: 1, action: 'publish' },
        })
      ).status(),
    ).toBe(403);
    await login(page, actor);
    await page.goto('/admin/work?performance=month');
    await expect(page.getByRole('heading', { name: 'Công việc', exact: true })).toBeVisible();
    await expect(page.getByRole('region', { name: 'Kết quả chăm sóc' })).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'Báo cáo và đánh giá' })).toHaveCount(0);
  });
}

test('sales aftercare keeps the paid commission, private evaluations and monthly totals in sync', async ({
  request,
  page,
  browser,
}) => {
  test.setTimeout(180000);
  const admin = await getQaAuth(request, api),
    manager = auth(admin);
  const { actor, email } = await employee(request, admin, 'sales_admin');
  const colleague = await employee(request, admin, 'sales_admin');
  const peer = auth(colleague.actor);
  const headers = auth(actor);
  const { id } = await data(
    await request.post(base + '/offline-intake', {
      headers: manager,
      data: {
        channel: 'Zalo',
        name: 'QA nhà xưởng ' + randomUUID().slice(0, 8),
        phone: '0907777812',
        message: 'Hỏi giá đèn',
      },
    }),
  );
  const contact = base + '/contacts/' + id,
    follow = base + '/followup/contact/' + id;
  const detail = await data(await request.get(contact, { headers: manager }));
  const staff = detail.assignee_options.find((u: { email: string }) => u.email === email).id;
  const peerId = detail.assignee_options.find((u: { email: string }) => u.email === colleague.email).id;
  await data(
    await request.put(contact + '/assignee', {
      headers: manager,
      data: { assigned_to: staff, expected_version: detail.contact.version },
    }),
  );
  const send = (version: number, action: string, fields: Record<string, unknown> = {}, owner = headers) =>
    request.post(follow, { headers: owner, data: { version, action, ...fields } });
  await data(await send(0, 'consult', { kind: 'Zalo', note: 'Khách cần báo giá 4 bộ đèn nhà xưởng' }));
  await data(await send(1, 'quote', { lines: [{ name: 'Đèn nhà xưởng', price: 250000, quantity: 4 }] }));
  const reference = 'TEST-' + randomUUID().slice(0, 8);
  expect((await send(2, 'order', { reference, quantities: [4] })).status()).toBe(400);
  await page.setContent('<article>QA · Xác nhận đặt 4 bộ đèn</article>');
  const orderImage = await page.locator('article').screenshot();
  const sales = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await login(sales, actor);
  await sales.goto('/admin/contacts/' + id);
  const panel = sales.getByRole('region', { name: 'Theo dõi chăm sóc' });
  await panel.getByRole('button', { name: 'Chốt đơn', exact: true }).click();
  await panel.getByLabel('Khách xác nhận qua').selectOption('Zalo');
  await panel.getByLabel('Mã đơn thực tế').fill(reference);
  await panel
    .getByLabel('Ảnh xác nhận đặt hàng')
    .setInputFiles({ name: 'order.png', mimeType: 'image/png', buffer: orderImage });
  await expect(panel.getByAltText('Xem trước ảnh xác nhận')).toBeVisible();
  await panel.screenshot({ path: '../tmp/nia-qa/order-confirmation.png' });
  await panel.getByRole('button', { name: 'Ghi nhận khách đặt hàng' }).click();
  await expect(panel.getByText('Chờ minh chứng', { exact: true })).toBeVisible();
  await panel.getByRole('button', { name: 'Xem ảnh đặt hàng' }).click();
  await expect(sales.getByRole('dialog', { name: 'Ảnh minh chứng' })).toBeVisible();
  await sales.keyboard.press('Escape');
  await page.setContent('<article>QA · Biên nhận giao hàng · Đã thu 1.000.000 đ</article>');
  const png = await page.locator('article').screenshot();
  await data(
    await request.post(follow, {
      headers,
      multipart: {
        action: 'submit',
        version: '3',
        note: 'Đã giao',
        proof: { name: 'test.png', mimeType: 'image/png', buffer: png },
      },
    }),
  );
  expect((await send(4, 'approve', { rate_bp: 300 }, manager)).status()).toBe(400);
  await data(await send(4, 'approve', { rate_bp: 300, confirmed: true }, manager));
  await data(await send(5, 'payout', { reference: 'TEST-' + randomUUID() }, manager));
  const token = (await data(await send(6, 'invite'))).token;
  const peerQueue = await data(
    await request.get(base + '/followup-queue?filter=aftercare&staff=' + peerId, { headers: manager }),
  );
  expect(peerQueue.items).toHaveLength(0);
  expect(peerQueue.counts.aftercare).toBe(0);
  expect([403, 404]).toContain((await request.get(follow, { headers: peer })).status());
  await sales.goto('/admin/work?care=aftercare');
  await sales.locator('a[href$="/contacts/' + id + '"]').click({ timeout: 20000 });
  await panel.getByRole('button', { name: 'Chăm sóc sau bán', exact: true }).click();
  await panel.getByLabel('Loại hỗ trợ').selectOption('Bảo hành');
  await panel.getByRole('button', { name: '9 giờ sáng mai' }).click();
  await expect(panel.getByLabel('Ngày giờ hẹn')).toHaveValue(/T09:00$/);
  await panel.getByLabel('Việc cần làm').fill('Kiểm tra bộ nguồn đèn');
  await panel.getByRole('button', { name: 'Lưu lịch sau bán' }).click();
  await expect(panel.getByRole('button', { name: 'Hoàn tất hỗ trợ' })).toBeVisible();
  await expect(panel.locator('[aria-current="step"]')).toContainText('Sau bán');
  await expect(panel.getByRole('button', { name: 'Chăm sóc sau bán', exact: true })).toHaveCount(0);
  expect((await send(8, 'start_aftercare', { kind: 'Đổi trả' })).status()).toBe(409);
  await data(
    await request.post(api + '/public/service-feedback', {
      data: { token, score: 2, callback: true, comment: 'Đèn chập chờn' },
    }),
  );
  await sales.reload();
  await expect(panel).toContainText('Đèn chập chờn');
  await expect(panel.getByRole('button', { name: 'Hoàn tất gọi lại' })).toHaveCount(0);
  await panel.getByRole('button', { name: 'Hoàn tất hỗ trợ' }).click();
  await panel.getByLabel('Kết quả hỗ trợ').fill('Đã thay bộ nguồn và gọi khách kiểm tra');
  await panel
    .getByLabel('Ảnh biên bản hoặc thiết bị')
    .setInputFiles({ name: 'service.png', mimeType: 'image/png', buffer: png });
  await panel.getByRole('button', { name: 'Xác nhận đã xử lý' }).click();
  await expect(panel).toContainText('Đã hỗ trợ sau bán');
  await expect(panel.locator('[aria-current="step"]')).toContainText('Sau bán');
  const done = await data(await request.get(follow, { headers }));
  expect((await request.post(contact + '/archive', { headers: manager })).status()).toBe(409);
  expect(done.stage).toBe('won');
  expect(done.paid_at).toBeTruthy();
  expect(done.appointment).toBeNull();
  expect((await send(done.version, 'payout', { reference: 'SECOND' }, manager)).status()).toBe(409);
  const serviced = await data(
    await request.get(base + '/followup-queue?filter=serviced&q=' + encodeURIComponent(done.order_ref), {
      headers,
    }),
  );
  expect(serviced.items.map((i: { id: string }) => i.id)).toEqual([id]);
  const personal = await data(await request.get(report + '?month=' + month, { headers }));
  expect(personal.trend).toContainEqual(
    expect.objectContaining({ period: month, won: 1, revenue: '1000000' }),
  );
  expect((await request.get(report + '?month=invalid', { headers })).status()).toBe(400);
  expect(personal.items).toHaveLength(1);
  expect(personal.items[0].metrics).toMatchObject({
    won: 1,
    serviced: 1,
    rated: 1,
    low: 1,
    paid: '30000',
    pending: '0',
    earned: '30000',
    revenue: '1000000',
    callback: 0,
  });
  const other = staff === 1 ? 2 : 1;
  expect(
    (await request.get(report + '?month=' + month + '&metric=won&staff=' + other, { headers })).status(),
  ).toBe(403);
  expect(
    (
      await request.post(report + '/reviews', {
        headers,
        data: { month, staff, revision: 0, action: 'publish' },
      })
    ).status(),
  ).toBe(403);
  await login(page, admin);
  await page.goto('/admin/work?performance=month');
  const section = page.getByRole('region', { name: 'Kết quả chăm sóc' });
  await section.getByLabel('Nhân viên báo cáo').selectOption(String(staff), { timeout: 15000 });
  await expect(section).toContainText('1.000.000 đ');
  await section.getByRole('button', { name: /Từ 1 đến 3 sao/ }).click();
  await expect(page.getByRole('dialog')).toContainText('Đèn chập chờn');
  await page.keyboard.press('Escape');
  await section.getByRole('button', { name: 'Viết đánh giá' }).click();
  for (const label of ['Giao tiếp với khách', 'Giữ đúng cam kết', 'Giải quyết vấn đề'])
    await section.getByLabel(label).selectOption('4');
  await section.getByLabel('Nhận xét và ví dụ thực tế').fill('Xử lý bảo hành đúng hẹn');
  await section.getByLabel('Mục tiêu tiếp theo').fill('Kiểm tra sau giao trong tuần đầu');
  await section.getByRole('button', { name: 'Gửi đánh giá cho nhân viên' }).click();
  await expect(section.getByText('Chưa xác nhận đã đọc')).toBeVisible();
  const peerReport = await data(await request.get(report + '?month=' + month, { headers: peer }));
  expect(peerReport.items).toHaveLength(1);
  expect(peerReport.items[0]).toMatchObject({ staff: peerId, reviews: [] });
  expect(
    (
      await request.post(report + '/reviews', {
        headers: peer,
        data: { action: 'acknowledge', month, staff, revision: 1 },
      })
    ).status(),
  ).toBe(403);
  expect(
    (
      await request.post(report + '/reviews', {
        headers: manager,
        data: { action: 'publish', month, staff, revision: 0 },
      })
    ).status(),
  ).toBe(409);
  const file = page.waitForEvent('download');
  await section.getByRole('button', { name: 'Xuất Excel' }).click();
  expect((await file).suggestedFilename()).toMatch(/\.xlsx$/);
  await section.screenshot({ path: '../tmp/nia-qa/review-manager.png' });
  await sales.goto('/admin/dashboard');
  await sales.getByRole('link', { name: /Đánh giá chưa đọc/ }).click({ timeout: 20000 });
  const mine = sales.getByRole('region', { name: 'Kết quả chăm sóc' });
  await expect(mine).toContainText('Xử lý bảo hành đúng hẹn');
  await expect(mine.getByLabel('Nhân viên báo cáo')).toHaveCount(0);
  await mine.getByRole('button', { name: 'Xác nhận đã đọc' }).click();
  await expect(mine).toContainText('Đã đọc ·');
  expect(await sales.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy();
  await mine.screenshot({ path: '../tmp/nia-qa/review-sales.png' });
  const prior = await data(await request.get(report + '?month=2020-01', { headers }));
  expect(prior.items[0].metrics.won).toBe(0);
  expect(prior.items[0].reviews).toHaveLength(0);
  await sales.close();
  await section.getByRole('button', { name: 'Làm mới' }).click();
  await expect(section).toContainText('Đã đọc ·');
  const chart = section.getByLabel('Chỉ số biểu đồ');
  await chart.selectOption('revenue');
  await section.getByRole('region', { name: 'Xu hướng sáu tháng' }).getByRole('button').nth(4).click();
  const previous = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)) - 2, 1))
    .toISOString()
    .slice(0, 7);
  await expect(section.getByLabel('Tháng báo cáo')).toHaveValue(previous);
  await expect(chart).toHaveValue('revenue');
  await expect(section.getByRole('button', { name: /Doanh số duyệt/ })).toBeDisabled();
});

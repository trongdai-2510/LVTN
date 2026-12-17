import { test, expect, type Page } from '@playwright/test';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { getQaAuth, loginQaActor, type QaAuth } from './qaAuth';
import { postPublicQaFixture } from './publicQa';

const api = process.env.API_BASE_URL!;
async function signIn(page: Page, auth: QaAuth) {
  await page.addInitScript(
    (value) =>
      sessionStorage.setItem(
        'song-thanh-admin-auth',
        JSON.stringify({
          accessToken: value.access_token,
          refreshToken: value.refresh_token,
          user: value.user,
          roles: value.roles,
          permissions: value.permissions,
        }),
      ),
    auth,
  );
}

test('Zalo intake, closed consultation, private feedback and callback', async ({
  page,
  request,
  browser,
}) => {
  const auth = await getQaAuth(request, api);
  await signIn(page, auth);
  await page.goto('/admin/contacts');
  await page.getByRole('button', { name: 'Tiếp nhận yêu cầu' }).click();
  await page.getByRole('button', { name: 'Khách mới' }).click();
  await page.getByLabel('Tên khách', { exact: true }).fill('QA Zalo ' + randomUUID());
  await page.getByLabel('Số điện thoại', { exact: true }).fill('0908724156');
  await page.getByLabel('Kênh tiếp nhận').selectOption('Zalo');
  await page.getByLabel('Nhu cầu của khách').fill('Khách hỏi thông số thiết bị qua Zalo');
  await page.getByRole('button', { name: 'Tạo phiếu liên hệ' }).click();
  const panel = page.getByRole('region', { name: 'Theo dõi chăm sóc' });
  await expect(panel.getByRole('button', { name: 'Ghi nhận tư vấn' })).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Kết thúc tư vấn' })).toHaveCount(0);
  await panel.getByRole('button', { name: 'Ghi nhận tư vấn' }).click();
  await panel.getByLabel('Kênh đã liên hệ').selectOption('Zalo');
  await panel.getByLabel('Nhu cầu đã xác nhận').fill('Khách cần kiểm tra thông số đèn');
  await panel.getByRole('button', { name: 'Lưu nội dung tư vấn' }).click();
  await panel.getByRole('button', { name: 'Kết thúc tư vấn' }).click();
  await panel.getByLabel('Nội dung xác nhận').fill('Khách đã nhận bảng thông số');
  const picture = await panel.screenshot();
  await panel
    .getByLabel('Ảnh xác nhận đã tư vấn')
    .setInputFiles({ name: 'consult.png', mimeType: 'image/png', buffer: picture });
  await expect(panel.getByAltText('Xem trước ảnh xác nhận')).toBeVisible();
  await panel.getByRole('button', { name: 'Đã giải quyết' }).click();
  await panel.getByRole('button', { name: 'Tạo liên kết đánh giá' }).click();
  const link = await panel.getByLabel('Liên kết gửi khách').inputValue();
  const customer = await browser.newPage();
  expect(link).toMatch(/\/dg#[A-Za-z0-9_-]{22}$/);
  await customer.goto(link);
  await customer.getByRole('button', { name: '2 sao' }).click();
  await customer.getByLabel('Ý kiến thêm').fill('Xin tư vấn thêm về công suất');
  await customer.getByRole('button', { name: 'Gửi đánh giá' }).click();
  await expect(customer.getByRole('heading', { name: 'Cảm ơn anh/chị đã phản hồi' })).toBeVisible();
  await expect(customer.getByText('Đã ghi nhận 2/5 sao')).toBeVisible();
  await expect(customer.getByText(/Đang cập nhật/)).toHaveCount(0);
  await customer.screenshot({ path: '../tmp/nia-qa/feedback-thanks.png' });
  await customer.close();
  expect(
    (
      await request.post(api + '/public/service-feedback', {
        data: { token: link.split('#')[1], score: 5, callback: false },
      })
    ).status(),
  ).toBe(404);
  const id = page.url().split('/').pop();
  const headers = { Authorization: 'Bearer ' + auth.access_token };
  const queue = await request.get(api + '/song-thanh/followup-queue', { headers });
  expect(queue.ok(), await queue.text()).toBeTruthy();
  expect((await queue.json()).data.items.some((task: { id: string }) => task.id === id)).toBe(true);
  await page.reload();
  await expect(panel).toContainText('Cần gọi lại');
  await expect(panel).toContainText('2/5');
  await panel.getByLabel('Nội dung xác nhận').fill('Đã gọi và giải đáp thắc mắc');
  await panel.getByRole('button', { name: 'Hoàn tất gọi lại' }).click();
  await expect(panel.getByText('Đã giải quyết', { exact: true }).first()).toBeVisible();
});

test('assigned quote, partial order, proof and independent commission approval', async ({
  request,
  page,
}) => {
  test.setTimeout(120_000);
  const admin = await getQaAuth(request, api);
  const headers = { Authorization: 'Bearer ' + admin.access_token };
  const role = await request.post(api + '/song-thanh/admin-roles', {
    headers,
    data: { name: 'QA sales ' + randomUUID() },
  });
  expect(role.ok()).toBeTruthy();
  const roleId = (await role.json()).data.role.id;
  expect(
    (
      await request.put(api + '/song-thanh/admin-roles/' + roleId + '/permissions', {
        headers,
        data: { permission_codes: ['quote.read', 'quote.update_status'] },
      })
    ).ok(),
  ).toBeTruthy();
  const email = randomUUID() + '@qa.invalid',
    password = 'Fixture!' + randomUUID();
  expect(
    (
      await request.post(api + '/song-thanh/admin-users', {
        headers,
        data: { email, display_name: 'QA sales', temporary_password: password, role_ids: [roleId] },
      })
    ).ok(),
  ).toBeTruthy();
  const login = await loginQaActor(request, api, email, password);
  const staffAuth = (await login.json()).data;
  const sales = { Authorization: 'Bearer ' + staffAuth.access_token };
  const group = (await (await request.get(api + '/public/product-groups?page_size=1')).json()).data.items[0];
  const fixture = await postPublicQaFixture(request, '/public/quote-requests', {
    full_name: 'QA quotation ' + randomUUID(),
    phone: '0901234567',
    email: randomUUID() + '@qa.invalid',
    message: 'Báo giá thiết bị',
    items: [{ product_group_id: group.id, quantity: 4 }],
  });
  expect(fixture.ok(), await fixture.text()).toBeTruthy();
  const id = (await fixture.json()).data.quote_request.id;
  const parent = api + '/song-thanh/quotes/' + id,
    follow = api + '/song-thanh/followup/quote/' + id;
  async function salesQueue() {
    const response = await request.get(api + '/song-thanh/followup-queue', { headers: sales });
    expect(response.ok(), await response.text()).toBeTruthy();
    return (await response.json()).data.items;
  }
  expect(await salesQueue()).not.toContainEqual(expect.objectContaining({ id }));
  expect((await request.get(follow, { headers: sales })).status()).toBe(404);
  expect((await request.get(parent, { headers: sales })).status()).toBe(404);
  expect(
    (
      await request.get(api + '/song-thanh/request-work/quote/' + id + '/timeline', { headers: sales })
    ).status(),
  ).toBe(404);
  const detail = (await (await request.get(parent, { headers })).json()).data;
  const assigned = detail.assignee_options.find((u: { email: string }) => u.email === email);
  expect(
    (
      await request.put(parent + '/assignee', {
        headers,
        data: { assigned_to: assigned.id, expected_version: detail.quote.version },
      })
    ).ok(),
  ).toBeTruthy();
  expect(
    await salesQueue(),
    'A newly assigned quote is work even before the first appointment',
  ).toContainEqual(expect.objectContaining({ id, source: 'quote' }));
  const mine = await request.get(api + '/song-thanh/operations/work?view=mine', { headers: sales });
  expect(mine.ok(), await mine.text()).toBeTruthy();
  expect((await mine.json()).data.items).toContainEqual(expect.objectContaining({ source_record_id: id }));
  const agent = await page
    .context()
    .browser()!
    .newPage({ viewport: { width: 390, height: 830 } });
  await signIn(agent, staffAuth);
  await agent.goto('/admin/dashboard');
  const tasks = agent.getByRole('region', { name: 'Việc cần ưu tiên' });
  await expect(tasks.locator('h3 a[href*="' + id + '"]')).toBeVisible();
  await expect(tasks.getByText('Không có việc cần chú ý lúc này.')).toHaveCount(0);
  await agent.goto('/admin/work?care=assigned');
  const assignedLink = agent.locator('a[href$="/quotes/' + id + '"]');
  await expect(assignedLink).toContainText('Mới giao');
  await assignedLink.click();
  await expect(agent.getByRole('button', { name: 'Hẹn liên hệ' })).toBeVisible();
  await expect(agent.getByRole('button', { name: 'Kết thúc tư vấn' })).toHaveCount(0);
  await agent.getByRole('button', { name: 'Lập báo giá' }).click();
  const material = agent.getByRole('combobox', { name: 'Vật tư 1' });
  await material.fill('đèn');
  const models = agent.getByRole('option');
  await expect(models.first()).toBeVisible();
  const model = await models.first().locator('b').innerText();
  await material.press('ArrowDown');
  await material.press('Enter');
  await expect(material).toHaveValue(model);
  await agent.reload();
  await expect(agent.getByRole('button', { name: 'Hẹn liên hệ' })).toBeVisible();
  async function change(version: number, action: string, fields: Record<string, unknown> = {}) {
    return request.post(follow, { headers: sales, data: { version, action, ...fields } });
  }
  const appointment = new Date(Date.now() + 3000).toISOString();
  expect(
    (
      await change(0, 'schedule', {
        appointment,
        note: 'Gọi lại xác nhận',
      })
    ).ok(),
  ).toBeTruthy();
  const managerPage = await page.context().browser()!.newPage();
  await signIn(managerPage, admin);
  await managerPage.goto('/admin/quotes/' + id);
  const managerPanel = managerPage.getByRole('region', { name: 'Theo dõi chăm sóc' });
  await expect(managerPanel.getByRole('button', { name: 'Đổi lịch' })).toBeVisible();
  await expect(managerPanel.getByRole('button', { name: 'Hẹn liên hệ' })).toHaveCount(0);
  await managerPage.close();
  const duplicate = await request.post(follow, {
    headers,
    data: {
      version: 1,
      action: 'schedule',
      appointment: new Date(Date.now() + 3_600_000).toISOString(),
      note: 'Quản lý đặt thêm lịch',
    },
  });
  expect(duplicate.status(), 'A second schedule cannot silently replace the current appointment').toBe(409);
  const unchanged = (await (await request.get(follow, { headers })).json()).data;
  expect(unchanged).toMatchObject({ version: 1, appointment, next_step: 'Gọi lại xác nhận' });
  expect((await salesQueue())[0]).toMatchObject({ id, appointment, next_step: 'Gọi lại xác nhận' });
  await expect
    .poll(async () => {
      const response = await request.get(api + '/song-thanh/operations/notifications', { headers: sales });
      return (await response.json()).data.items.some(
        (row: { type: string; source_record_id: string }) =>
          row.type === 'followup_due' && row.source_record_id === id,
      );
    })
    .toBe(true);
  const quote = { lines: [{ name: 'Thiết bị A', quantity: 4, price: 200000 }] };
  expect((await change(0, 'quote', quote)).status()).toBe(409);
  expect((await change(1, 'quote', quote)).ok()).toBeTruthy();
  await agent.goto('/admin/quotes/' + id);
  const salesPanel = agent.getByRole('region', { name: 'Theo dõi chăm sóc' });
  await salesPanel.getByRole('button', { name: 'Tạo liên kết báo giá' }).click();
  const url = await salesPanel.getByLabel('Liên kết gửi khách').inputValue();
  expect(url).toMatch(/\/bg#[A-Za-z0-9_-]{22}$/);
  const token = url.split('#')[1];
  const feedback = api + '/public/service-feedback/';
  const preview = (await (await request.post(feedback + 'quote', { data: { token } })).json()).data;
  expect(Object.keys(preview).sort()).toEqual(['expires', 'issued', 'lines', 'number', 'total']);
  const customer = await page
    .context()
    .browser()!
    .newPage({ viewport: { width: 360, height: 800 } });
  await customer.goto(url);
  await expect(customer.getByText('800.000 đ').first()).toBeVisible();
  await customer.getByLabel('Cần điều chỉnh').check();
  await customer.getByLabel('Nội dung cần điều chỉnh').fill('Giảm còn 2 bộ');
  await customer.evaluate(() => window.scrollTo(0, 0));
  await customer.screenshot({ path: '../tmp/nia-qa/quote-response.png' });
  await customer.getByRole('button', { name: 'Gửi phản hồi' }).click();
  await expect(customer.getByRole('heading', { name: 'Đã gửi phản hồi' })).toBeVisible();
  expect((await request.post(feedback + 'respond', { data: { token, response: 'accept' } })).status()).toBe(
    404,
  );
  expect((await change(4, 'order', { quantities: [2], reference: 'BLOCKED' })).status()).toBe(400);
  expect((await change(4, 'share_quote')).status()).toBe(409);
  async function expectAlert(type: string) {
    await expect
      .poll(async () => {
        const inbox = await request.get(api + '/song-thanh/operations/notifications', { headers: sales });
        return (await inbox.json()).data.items.some(
          (item: { type: string; source_record_id: string }) =>
            item.type === type && item.source_record_id === id,
        );
      })
      .toBe(true);
  }
  await expectAlert('quote_response');
  await agent.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(salesPanel).toContainText('Giảm còn 2 bộ');
  await expect(salesPanel.getByRole('button', { name: 'Chốt đơn' })).toHaveCount(0);
  await salesPanel.getByRole('button', { name: 'Sửa báo giá' }).click();
  await salesPanel.getByLabel('Số lượng', { exact: true }).fill('2');
  await salesPanel.getByRole('button', { name: 'Lưu phiên bản báo giá' }).click();
  await salesPanel.getByRole('button', { name: 'Tạo liên kết báo giá' }).click();
  const revised = await salesPanel.getByLabel('Liên kết gửi khách').inputValue();
  await customer.goto(revised);
  await expect(customer.getByText('400.000 đ').first()).toBeVisible();
  await customer.getByLabel('Đồng ý báo giá').check();
  await customer.getByRole('button', { name: 'Gửi phản hồi' }).click();
  await expect(customer.getByRole('heading', { name: 'Đã gửi phản hồi' })).toBeVisible();
  await customer.close();
  await agent.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(salesPanel).toContainText('Khách đồng ý');
  await salesPanel.getByLabel('Mã đơn thực tế').fill('QA-' + randomUUID());
  await salesPanel.getByRole('button', { name: 'Ghi nhận khách đặt hàng' }).click();
  await expect(salesPanel).toContainText('Chờ minh chứng');
  await agent.close();
  expect((await change(8, 'submit', { note: 'Thiếu ảnh' })).status()).toBe(400);
  await page.setContent(
    '<article style="width:520px;padding:28px;font:18px Arial;border:2px solid #135989"><h2>Phiếu giao hàng thử nghiệm</h2><p>Thiết bị A · 2 × 200.000 đ</p><strong>Đã thu 400.000 đ</strong></article>',
  );
  const png = await page.locator('article').screenshot();
  const evidence = await request.post(follow, {
    headers: sales,
    multipart: {
      version: '8',
      action: 'submit',
      note: 'Phiếu giao hàng và thu tiền',
      proof: { name: 'phieu.png', mimeType: 'image/png', buffer: png },
    },
  });
  expect(evidence.status(), await evidence.text()).toBe(201);
  expect((await change(9, 'approve', { rate_bp: 300 })).status()).toBe(403);
  await expect
    .poll(async () => {
      const inbox = (
        await (await request.get(api + '/song-thanh/operations/notifications', { headers })).json()
      ).data;
      return inbox.items.some(
        (r: { type: string; source_record_id: string }) =>
          r.type === 'followup_review' && r.source_record_id === id,
      );
    })
    .toBe(true);
  const locked = (await (await request.get(parent, { headers })).json()).data.quote;
  const reassignment = await request.put(parent + '/assignee', {
    headers,
    data: { assigned_to: null, expected_version: locked.version },
  });
  expect(reassignment.status()).toBe(409);
  const staffPage = await page
    .context()
    .browser()!
    .newPage({ viewport: { width: 390, height: 830 } });
  await signIn(staffPage, staffAuth);
  await staffPage.goto('/admin/quotes/' + id);
  const staffPanel = staffPage.getByRole('region', { name: 'Theo dõi chăm sóc' });
  await expect(staffPanel).toContainText('Chờ đối soát');
  await expect(staffPanel.getByAltText('Minh chứng giao hàng và thu tiền')).toBeVisible();
  await staffPanel.screenshot({ path: '../tmp/nia-qa/staff-mobile.png' });
  await expect(staffPanel.getByRole('button', { name: 'Xác nhận hoa hồng' })).toHaveCount(0);
  expect(await staffPage.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await signIn(page, admin);
  await page.goto('/admin/quotes/' + id);
  const panel = page.getByRole('region', { name: 'Theo dõi chăm sóc' });
  await expect(panel.getByAltText('Minh chứng giao hàng và thu tiền')).toBeVisible();
  await panel.getByRole('button', { name: 'Trả lại', exact: true }).click();
  await panel.getByLabel('Nội dung cần bổ sung').fill('Xin bổ sung chứng từ thu tiền');
  await panel.getByRole('button', { name: 'Yêu cầu bổ sung' }).click();
  await expect(panel).toContainText('Chờ minh chứng');
  await expectAlert('proof_returned');
  await staffPage.reload();
  await expect(staffPanel).toContainText('Xin bổ sung chứng từ thu tiền');
  await staffPanel.getByLabel('Nội dung xác nhận').fill('Đã bổ sung chứng từ thu tiền');
  await staffPanel
    .getByLabel('Ảnh minh chứng giao và thu tiền')
    .setInputFiles({ name: 'phieu-moi.png', mimeType: 'image/png', buffer: png });
  await staffPanel.getByRole('button', { name: 'Nộp minh chứng' }).click();
  await expect(staffPanel).toContainText('Chờ đối soát');
  await staffPage.close();
  await page.reload();
  await expect(panel.getByAltText('Minh chứng giao hàng và thu tiền')).toBeVisible();
  await expect(panel).toContainText('Đã bổ sung chứng từ thu tiền');
  await panel.getByLabel('Tỷ lệ hoa hồng (%)').fill('3');
  await panel.getByLabel('Đã đối chiếu chứng từ').check();
  await panel.screenshot({ path: '../tmp/nia-qa/commission-review.png' });
  await panel.getByRole('button', { name: 'Xác nhận hoa hồng' }).click();
  await expect(panel).toContainText('Đã duyệt hoa hồng');
  await expect(panel).toContainText('12.000 đ');
  const state = (await (await request.get(follow, { headers: sales })).json()).data;
  expect(state.beneficiary).toBe(assigned.id);
  expect(Number(state.amount)).toBe(400000);
  expect(state.stage).toBe('won');
  const done = (await (await request.get(parent, { headers: sales })).json()).data.quote;
  expect(done.status).toBe('done');
  expect(
    (
      await request.post(follow, { headers, data: { action: 'approve', rate_bp: 300, version: 11 } })
    ).status(),
  ).toBe(409);
  const reference = 'PC-' + randomUUID();
  expect((await change(12, 'payout', { reference })).status()).toBe(403);
  await panel.getByLabel('Mã phiếu chi').fill(reference);
  await panel.getByLabel('Đã chi 12.000 đ').check();
  await panel.getByRole('button', { name: 'Xác nhận đã chi' }).click();
  await expect(panel).toContainText('Đã chi hoa hồng');
  expect(
    (await request.post(follow, { headers, data: { action: 'payout', version: 13, reference } })).status(),
  ).toBe(409);
  await expectAlert('commission_approved');
  await expectAlert('commission_paid');
  await page.goto('/admin/dashboard');
  const quick = page.getByRole('navigation', { name: 'Chăm sóc và hoa hồng' });
  await expect(quick).toBeVisible();
  await quick.screenshot({ path: '../tmp/nia-qa/care-dashboard.png' });
  await expect(
    page
      .getByRole('region', { name: 'Việc cần ưu tiên' })
      .getByRole('navigation', { name: 'Chăm sóc và hoa hồng' }),
  ).toBeVisible();
  expect(await quick.getByRole('link').count()).toBeLessThanOrEqual(4);
  for (const count of await quick.locator('b').allTextContents()) expect(Number(count)).toBeGreaterThan(0);
  await quick.getByRole('link', { name: 'Chăm sóc khách hàng' }).click();
  const care = page.getByRole('region', { name: 'Lịch chăm sóc' });
  const status = care.getByLabel('Lọc lịch chăm sóc');
  await expect(status).toHaveValue('active');
  await status.selectOption('pending');
  await expect(status).toHaveValue('pending');
  await status.selectOption('paid');
  await expect(care).toContainText(state.order_ref);
  const staffFilter = care.getByLabel('Lọc theo nhân viên');
  if (await staffFilter.count()) await staffFilter.selectOption(String(assigned.id));
  await care.getByText('Kết quả nhân viên và hoa hồng').click();
  await expect(care).toContainText('12.000 đ');
  await expect(care.locator('tbody tr')).toHaveCount(1);
  await care.screenshot({ path: '../tmp/nia-qa/care-queue.png' });
  await page.setViewportSize({ width: 360, height: 780 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('a rejected estimate needs a reason and earns no commission', async ({ request, page }) => {
  const admin = await getQaAuth(request, api);
  const headers = { Authorization: 'Bearer ' + admin.access_token };
  const intake = await request.post(api + '/song-thanh/offline-intake', {
    headers,
    data: {
      name: 'QA Hotline ' + randomUUID(),
      phone: '0908223556',
      channel: 'Hotline',
      message: 'Báo giá theo điện thoại',
    },
  });
  const id = (await intake.json()).data.id;
  const url = api + '/song-thanh/followup/contact/' + id;
  expect(
    (
      await request.post(url, { headers, data: { action: 'resolved', version: 0, note: 'Đóng sớm' } })
    ).status(),
  ).toBe(409);
  expect(
    (
      await request.post(url, {
        headers,
        data: { action: 'quote', version: 0, lines: [{ name: 'Đèn', price: 1, quantity: 1 }] },
      })
    ).status(),
  ).toBe(409);
  expect(
    (
      await request.post(url, {
        headers,
        data: { action: 'consult', version: 0, kind: 'Điện thoại', note: 'Đã xác nhận model cần báo giá' },
      })
    ).ok(),
  ).toBeTruthy();
  expect(
    (
      await request.post(url, {
        headers,
        data: { action: 'quote', version: 1, lines: [{ name: 'Thiết bị B', quantity: 1, price: 550000 }] },
      })
    ).ok(),
  ).toBeTruthy();
  expect(
    (await request.post(url, { headers, data: { action: 'lost', version: 2, note: '' } })).status(),
  ).toBe(400);
  const loss = { action: 'lost', version: 2, note: 'Khách chọn nhà cung cấp khác' };
  expect((await request.post(url, { headers, data: loss })).status()).toBe(400);
  await page.setContent('<p>QA · Đã chọn nhà cung cấp khác</p>');
  const proof = { name: 'loss.png', mimeType: 'image/png', buffer: await page.locator('p').screenshot() };
  expect((await request.post(url, { headers, multipart: { ...loss, proof } })).ok()).toBeTruthy();
  const result = (await (await request.get(url, { headers })).json()).data;
  expect(result.stage).toBe('lost');
  expect(result.commission).toBeNull();
  expect((await request.post(url, { headers, data: { action: 'invite', version: 3 } })).status()).toBe(409);
});

test('existing customer intake links a single profile and manages a single appointment', async ({
  page,
  request,
}) => {
  test.setTimeout(90000);
  const auth = await getQaAuth(request, api);
  const headers = { Authorization: 'Bearer ' + auth.access_token };
  const name = 'QA existing ' + randomUUID().slice(0, 8);
  const created = await request.post(api + '/song-thanh/customers', {
    headers,
    data: { full_name: name, phone: '0907777865' },
  });
  expect(created.ok(), await created.text()).toBeTruthy();
  await signIn(page, auth);
  await page.goto('/admin/customers');
  await page.getByRole('button', { name: 'Tiếp nhận yêu cầu', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Tiếp nhận yêu cầu' });
  await dialog.getByLabel('Tìm khách hàng').fill(name);
  await dialog.getByRole('button', { name: new RegExp(name) }).click();
  await dialog.getByLabel('Nhu cầu mới').fill('Khảo sát đèn nhà xưởng');
  await dialog.getByRole('button', { name: 'Tạo phiếu liên hệ' }).click();
  await page.waitForURL(/contacts\/[\da-f-]+$/);
  const id = page.url().split('/').pop();
  const profile = await request.get(api + '/song-thanh/customers?q=' + encodeURIComponent(name), { headers });
  const matches = (await profile.json()).data.items;
  expect(matches).toHaveLength(1);
  expect(Number(matches[0].contact_count)).toBe(1);
  const panel = page.getByRole('region', { name: 'Theo dõi chăm sóc' });
  const follow = api + '/song-thanh/followup/contact/' + id;
  const appointment = new Date(Date.now() + 3600000).toISOString();
  await expect(panel.getByRole('button', { name: 'Hẹn liên hệ' })).toBeVisible();
  const due = await request.post(follow, {
    headers,
    data: { action: 'schedule', version: 0, appointment, note: 'Gọi khách' },
  });
  expect(due.ok(), await due.text()).toBeTruthy();
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(panel.getByText('Gọi khách', { exact: true })).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Hẹn liên hệ' })).toHaveCount(0);
  await panel.getByRole('button', { name: 'Đổi lịch' }).click();
  await panel.getByLabel('Ngày giờ hẹn').fill('2035-06-01T10:00');
  await panel.getByLabel('Việc cần làm').fill('Khảo sát tại chỗ');
  await panel.getByRole('button', { name: 'Lưu lịch mới' }).click();
  await expect(panel.getByText('Khảo sát tại chỗ', { exact: true })).toBeVisible();
  await panel.scrollIntoViewIfNeeded();
  await panel.screenshot({ path: '../tmp/nia-qa/appointment.png' });
  await page.goto('/admin/customers/' + matches[0].id);
  await page.getByRole('button', { name: 'Tiếp nhận', exact: true }).click();
  const open = dialog.getByRole('region', { name: 'Đang xử lý' });
  await expect(open).toContainText('Khảo sát tại chỗ');
  await dialog.screenshot({ path: '../tmp/nia-qa/existing-intake.png' });
  await open.getByRole('link').click();
  await page.waitForURL('**/contacts/' + id);
  await panel.getByRole('button', { name: 'Hoàn tất hẹn' }).click();
  await panel.getByLabel('Kết quả cuộc hẹn').fill('Khách yêu cầu báo giá');
  await panel.getByRole('button', { name: 'Ghi nhận kết quả hẹn' }).click();
  await expect(panel.getByRole('button', { name: 'Hẹn liên hệ' })).toBeVisible();
  const state = (await (await request.get(follow, { headers })).json()).data;
  expect(state.appointment).toBeNull();
  const change = (action: string, version: number, note: string) =>
    request.post(follow, { headers, data: { action, version, appointment, note } });
  const race = await Promise.all([
    change('schedule', 3, 'Gọi lần hai'),
    change('schedule', 3, 'Đặt lịch khác'),
  ]);
  expect(race.map((r) => r.status()).sort()).toEqual([201, 409]);
  expect((await change('cancel_schedule', 4, '')).status()).toBe(400);
  expect((await change('cancel_schedule', 4, 'Khách xin hủy')).ok()).toBeTruthy();
  const cancelled = (await (await request.get(follow, { headers })).json()).data;
  expect(cancelled.appointment).toBeNull();
  expect(cancelled.entries[0].details.note).toBe('Khách xin hủy');
  expect(state.entries.map((e: { action: string }) => e.action)).toEqual([
    'complete_schedule',
    'reschedule',
    'schedule',
  ]);
});

test('reference price, negotiated price, private reason and expiring customer links', async ({ request }) => {
  const database = process.env.DATABASE_NAME;
  expect(database).toMatch(/_qa_nia_\d{13}$/);
  expect(database).toBe(process.env.NIA_QA_DATABASE);
  const db = createRequire(resolve('../api/package.json'))('knex')({
    client: 'pg',
    connection: {
      host: process.env.DATABASE_HOST,
      port: Number(process.env.DATABASE_PORT || 5432),
      database,
      user: process.env.DATABASE_USER,
      password: process.env.DATABASE_PASSWORD,
    },
  });
  try {
    const v = await db('product_variant as v')
      .join('product_group as g', 'v.product_group_id', 'g.id')
      .where({
        'v.status': 'active',
        'g.status': 'active',
        'v.publish_status': 'published',
        'g.publish_status': 'published',
        'v.review_status': 'approved',
        'g.review_status': 'approved',
      })
      .whereNull('v.deleted_at')
      .whereNull('g.deleted_at')
      .whereNotNull('v.model_code')
      .orderBy('v.id')
      .first('v.id', 'v.model_code', 'v.product_group_id', 'v.public_price_mode', 'v.public_price_amount');
    const variant = () => db('product_variant').where({ id: v.id });
    const fixture = (expected_public_price: number) =>
      postPublicQaFixture(request, '/public/quote-requests', {
        full_name: 'QA price ' + randomUUID(),
        phone: '0901234567',
        email: randomUUID() + '@qa.invalid',
        items: [
          {
            product_group_id: v.product_group_id,
            product_variant_id: v.id,
            quantity: 4,
            expected_public_price,
          },
        ],
      });
    let id: string;
    try {
      await variant().update({ public_price_mode: 'public_price', public_price_amount: 250000 });
      expect((await fixture(300000)).status()).toBe(409);
      const accepted = await fixture(250000);
      expect(accepted.ok(), await accepted.text()).toBeTruthy();
      id = (await accepted.json()).data.quote_request.id;
      await variant().update({ public_price_amount: 260000 });
      const admin = await getQaAuth(request, api);
      const headers = { Authorization: 'Bearer ' + admin.access_token };
      const path = api + '/song-thanh/quotes/' + id;
      const detail = (await (await request.get(path, { headers })).json()).data;
      const assigned = await request.put(path + '/assignee', {
        headers,
        data: { assigned_to: detail.assignee_options[0].id, expected_version: detail.quote.version },
      });
      expect(assigned.ok(), await assigned.text()).toBeTruthy();
      const change = (action: string, version: number, lines?: unknown[]) =>
        request.post(api + '/song-thanh/followup/quote/' + id, { headers, data: { action, version, lines } });
      const line = { name: v.model_code, variant_id: v.id, quantity: 4, price: 230000, reference: 250000 };
      expect((await change('quote', 0, [line])).status()).toBe(400);
      expect((await change('quote', 0, [{ ...line, reference: 230000 }])).status()).toBe(400);
      const internal = { ...line, reason: 'QA private discount' };
      const saved = await change('quote', 0, [internal]);
      expect(saved.ok(), await saved.text()).toBeTruthy();
      const share = async (version: number) =>
        (await (await change('share_quote', version)).json()).data.token;
      const preview = (token: string) =>
        request.post(api + '/public/service-feedback/quote', { data: { token } });
      const token = await share(1);
      expect(token).toMatch(/^[A-Za-z0-9_-]{22}$/);
      const response = (await (await preview(token)).json()).data;
      expect(response.total).toBe(920000);
      expect(response.lines).toEqual([{ name: v.model_code, price: 230000, quantity: 4 }]);
      const follow = () => db('request_followup').where({ quote_id: id });
      const old = randomBytes(32).toString('hex');
      await follow().update({ share_hash: createHash('sha256').update(old).digest('hex') });
      expect((await preview(old)).ok()).toBeTruthy();
      const fresh = await share(2);
      expect((await preview(old)).status()).toBe(404);
      await follow().update({ share_until: new Date(Date.now() - 60000) });
      expect((await preview(fresh)).status()).toBe(404);
      const current = await share(3);
      expect((await change('quote', 4, [internal])).ok()).toBeTruthy();
      expect((await preview(current)).status()).toBe(404);
    } finally {
      await variant().update({
        public_price_mode: v.public_price_mode,
        public_price_amount: v.public_price_amount,
      });
    }
  } finally {
    await db.destroy();
  }
});

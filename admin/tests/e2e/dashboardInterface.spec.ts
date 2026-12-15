import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';

const artifacts = path.resolve(__dirname, '../../tmp/qa-artifacts/interface-previews');
const permissions = ['ai.use', 'product_group.read', 'contact.read', 'quote.read', 'contact.update_status', 'quote.update_status', 'page_content.read', 'import.read'];

async function dashboardFixture(page: Page, access = permissions, queueState: 'busy' | 'media' | 'clear' = 'busy') {
  const user = { id: 'dashboard-interface', display_name: 'Nhân viên Song Thành', email: 'dashboard@example.invalid', status: 'active' };
  const reads: string[] = [];
  const writes: string[] = [];
  let unavailable = false;
  await page.addInitScript((session) => sessionStorage.setItem('song-thanh-admin-auth', JSON.stringify(session)), {
    accessToken: 'dashboard-fixture', refreshToken: 'dashboard-fixture-refresh', user, roles: ['editor'], permissions: access
  });
  await page.route('**/*', async (route) => {
    const request = route.request(), url = new URL(request.url());
    if (url.origin === 'http://localhost:3001' && !url.pathname.startsWith('/api/')) return route.continue();
    const pathname = url.pathname.replace(/^\/api/, '');
    if (request.method() !== 'GET') { writes.push(pathname); return route.abort(); }
    reads.push(pathname);
    const json = (data: unknown) => route.fulfill({ json: { ok: true, data } });
    if (pathname === '/auth/me') return json({ user, roles: ['editor'], permissions: access });
    if (unavailable && /dashboard\/analytics|operations\/overview/.test(pathname)) return route.fulfill({ status: 503, json: { ok: false, error: { code: 'FIXTURE_OFFLINE', message: 'Chưa tải được số liệu.' } } });
    if (pathname === '/public/site-shell') return json({});
    if (pathname.endsWith('/dashboard/analytics')) {
      const end = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' });
      const values = [14, 9, 18, 26, 17, 32, 21, 27, 40, 31, 45, 38, 33, 51, 44, 49, 42, 56, 47, 62];
      const series = values.map((view_count, index) => {
        const key = new Date(Date.parse(`${end}T00:00:00Z`) - (19 - index) * 86400000).toISOString().slice(0, 10);
        return { key, label: key.slice(5).split('-').reverse().join('/'), view_count };
      });
      return json({ range: { mode: 'days', year: Number(end.slice(0, 4)), month: null, start_date: series[0].key, end_date: end, label: '20 ngày gần nhất' }, traffic: { total: values.reduce((a, b) => a + b, 0), series }, top_products: [
        { id: 'product-fixture-1', name: 'Cáp điện hạ thế', slug: 'cap-dien', brand_name: 'Song Thành', period_view_count: 178, total_view_count: 410 },
        { id: 'product-fixture-2', name: 'Thiết bị đóng cắt', slug: 'thiet-bi-dong-cat', brand_name: 'Song Thành', period_view_count: 134, total_view_count: 292 }
      ] });
    }
    if (pathname.endsWith('/operations/overview') && queueState !== 'busy') return json({ counts: { mine: queueState === 'clear' ? 0 : 6, available: 0, blocked: queueState === 'clear' ? 0 : 4, due: 0, open: queueState === 'clear' ? 0 : 6 }, capabilities: ['media'], as_of: new Date().toISOString(), attention: queueState === 'clear' ? [] : [1, 2, 3].map((count) => ({ source_module: 'media', source_record_id: `media-${count}`, title: `Tài liệu thiết bị ${count}`, route: `/media?batch_id=media-${count}`, work_state: 'blocked', blocker_reason: `${count} tệp chưa xác định được đích gán.`, due_at: null })) });
    if (pathname.endsWith('/operations/overview')) return json({ counts: { mine: 7, available: 4, blocked: 2, due: 1, open: 12 }, capabilities: ['contact', 'quote'], as_of: new Date().toISOString(), attention: [
      { source_module: 'contact', source_record_id: 'contact-fixture-1', title: 'Yêu cầu tư vấn thiết bị', route: '/contacts/contact-fixture-1', work_state: 'blocked', blocker_reason: 'Cần phân công lại người phụ trách.', due_at: null },
      { source_module: 'quote', source_record_id: 'quote-fixture-1', title: 'Báo giá hệ thống điện', route: '/quotes/quote-fixture-1', work_state: 'blocked', blocker_reason: 'Cần kiểm tra thông tin báo giá.', due_at: null }
    ] });
    if (/\/(contacts|quotes)$/.test(pathname)) {
      const contact = pathname.endsWith('/contacts'), active = url.searchParams.get('status') === 'in_progress';
      const total = queueState !== 'busy' ? 0 : contact ? active ? 4 : 6 : active ? 2 : 3;
      return json({ items: total ? [{ id: contact ? 'contact-fixture-1' : 'quote-fixture-1', full_name: contact ? 'Nguyễn Minh Anh' : 'Trần Quốc Huy', company_name: contact ? 'Công ty Kỹ thuật Minh An' : 'Công ty Cơ điện Thành Phát', created_at: new Date().toISOString(), assigned_to_label: 'Nhân viên Song Thành' }] : [], total, pagination: { total, page: 1, page_size: 2 }, assignee_options: [{ id: 1, email: user.email }] });
    }
    if (/\/(product-groups|page-contents|import-batches)$/.test(pathname)) {
      const total = url.searchParams.get('publish_status') === 'published' ? 128 : queueState !== 'busy' ? 0 : pathname.endsWith('/product-groups') ? 5 : 2;
      return json({ items: [], total, pagination: { total, page: 1, page_size: 1 } });
    }
    return json({ items: [], unread_count: 0, total: 0, pagination: { total: 0, page: 1, page_size: 20 }, next_cursor: null });
  });
  return { reads, writes, setUnavailable: (value: boolean) => { unavailable = value; } };
}

test('dashboard layout, chart controls and priority links work across screen sizes', async ({ page }) => {
  const fixture = await dashboardFixture(page);
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await mkdir(artifacts, { recursive: true });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/admin/dashboard');
  await expect(page.getByRole('heading', { name: 'Tổng quan', exact: true })).toBeVisible();
  await expect(page.locator('[data-dashboard-analytics] svg[tabindex]')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Việc của tôi: 7', exact: true })).toBeVisible();
  await page.screenshot({ path: path.join(artifacts, 'dashboard-work.png'), fullPage: true });
  await page.getByRole('button', { name: 'Báo cáo chi tiết', exact: true }).click();
  const metrics = page.getByRole('region', { name: 'Số liệu tổng quan' });
  await expect(metrics.locator('.animate-pulse')).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Số liệu tổng quan' })).toContainText('Lượt xem trang');
  await expect(page.locator('[data-dashboard-chart] svg[tabindex]')).toBeVisible();
  const analytics = page.locator('[data-dashboard-analytics]');
  const priority = page.getByRole('region', { name: 'Việc cần ưu tiên', exact: true });
  expect((await analytics.boundingBox())!.y).toBeLessThan(400);
  await expect(priority).toHaveCount(0);
  await expect(page.getByRole('navigation',{name:'Chọn báo cáo'})).toBeVisible();
  await expect(page.getByRole('button',{name:'Website',exact:true})).toHaveAttribute('aria-pressed','true');
  const traffic = page.locator('[data-dashboard-traffic]');
  await traffic.getByRole('button', { name: 'Bảng số liệu', exact: true }).click();
  await expect(traffic.getByRole('table').locator('tbody tr')).toHaveCount(20);
  await traffic.getByRole('button', { name: 'Biểu đồ', exact: true }).click();
  await page.screenshot({ path: path.join(artifacts, 'dashboard-desktop.png'), fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: path.join(artifacts, 'dashboard-mobile.png'), fullPage: true });
  for (const width of [320, 390, 768, 1024, 1440, 2560]) {
    await page.setViewportSize({ width, height: 900 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  }
  const accessibility = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze();
  expect(accessibility.violations).toEqual([]);
  await page.getByRole('button', { name: 'Theo năm', exact: true }).click();
  await page.getByLabel('Chọn năm', { exact: true }).selectOption('2020');
  await page.getByRole('button', { name: 'Tổng quan', exact: true }).click();
  await expect(page.getByLabel('Khoảng thời gian tổng quan')).toHaveValue('year');
  await expect(page.getByLabel('Khoảng thời gian tổng quan').locator('option:checked')).toHaveText('Năm 2020');
  expect(errors).toEqual([]);
  expect(fixture.writes).toEqual([]);
});

test('dashboard replaces unavailable statistics and recovers on refresh', async ({ page }) => {
  const fixture = await dashboardFixture(page);
  fixture.setUnavailable(true);
  await page.goto('/admin/dashboard');
  await page.getByRole('button', { name: 'Báo cáo chi tiết', exact: true }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'Không tải được số liệu lượt xem.' })).toBeVisible();
  await expect(page.locator('[data-dashboard-chart]')).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Việc của tôi: 7', exact: true })).toHaveCount(0);
  fixture.setUnavailable(false);
  await page.getByRole('button', { name: 'Làm mới', exact: true }).click();
  await expect(page.locator('[data-dashboard-chart] svg[tabindex]')).toBeVisible();
  await page.getByRole('button', { name: 'Tổng quan', exact: true }).click();
  await expect(page.getByRole('link', { name: 'Việc của tôi: 7', exact: true })).toBeVisible();
  expect(fixture.writes).toEqual([]);
});

test('contact-only access shows its workspace without product analytics or an AI launcher', async ({ page }) => {
  const fixture = await dashboardFixture(page, ['contact.read']);
  await page.goto('/admin/dashboard');
  await expect(page.getByRole('heading', { name: 'Tổng quan', exact: true })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Việc cần ưu tiên', exact: true })).toBeVisible();
  await expect(page.locator('[data-dashboard-analytics]')).toHaveCount(0);
  await expect(page.getByText('Phân tích sản phẩm', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Mở NIA', exact: true })).toHaveCount(0);
  expect(fixture.reads).not.toContain('/song-thanh/dashboard/analytics');
  expect(fixture.writes).toEqual([]);
});

test('detailed reports load on demand and expand across the available width', async ({ page }) => {
  await dashboardFixture(page);
  let requested = 0;
  await page.route('**/song-thanh/dashboard/requests-report?**', (route) => {
    requested++;
    return route.fulfill({ status: 503, json: { ok: false, error: { code: 'REPORT_OFFLINE', message: 'Chưa tải được báo cáo.' } } });
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/admin/dashboard');
  await page.getByRole('button', { name: 'Báo cáo chi tiết', exact: true }).click();
  await expect(page.locator('[data-dashboard-chart] svg[tabindex]')).toBeVisible();
  expect(requested).toBe(0);
  await page.getByRole('button',{name:'Liên hệ & báo giá',exact:true}).click();
  const report = page.getByRole('region', { name: 'Báo cáo xử lý liên hệ và báo giá', exact: true });
  await expect(report.getByRole('alert')).toBeVisible();
  expect(requested).toBeGreaterThan(0);
  const reportWidth = (await report.boundingBox())!.width;
  expect(reportWidth).toBeGreaterThan(1000);
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test('empty request queues keep media work visible in a compact overview', async ({ page }) => {
  const fixture = await dashboardFixture(page, [...permissions, 'file.read', 'product_variant.read'], 'media');
  await mkdir(artifacts, { recursive: true });
  await page.setViewportSize({ width: 1536, height: 674 });
  await page.goto('/admin/dashboard');
  const priority = page.getByRole('region', { name: 'Việc cần ưu tiên', exact: true });
  const summary = page.getByRole('navigation', { name: 'Góc nhìn công việc từ Dashboard' });
  await expect(summary.getByRole('link', { name: 'Cần chú ý: 4', exact: true })).toBeVisible();
  const positions = await summary.getByRole('link').evaluateAll((links) => links.map((link) => link.getBoundingClientRect().top));
  expect(new Set(positions).size).toBe(1);
  expect((await summary.boundingBox())!.height).toBeLessThan(90);
  expect((await page.getByRole('region', { name: 'Số liệu tổng quan' }).boundingBox())!.height).toBeLessThanOrEqual(100);
  const chart=page.locator('[data-dashboard-traffic]');
  expect((await priority.boundingBox())!.x).toBeLessThan((await chart.boundingBox())!.x);
  await expect(chart.locator('svg[tabindex]')).toBeVisible();
  await expect(priority.getByRole('link', { name: 'Tài liệu thiết bị 3', exact: true })).toBeVisible();
  expect((await priority.boundingBox())!.y+(await priority.boundingBox())!.height).toBeLessThanOrEqual(658);
  await priority.getByRole('link', { name: 'Tài liệu thiết bị 3', exact: true }).scrollIntoViewIfNeeded();
  const lastTask = (await priority.getByRole('link', { name: 'Tài liệu thiết bị 3', exact: true }).boundingBox())!;
  expect(lastTask.y + lastTask.height).toBeLessThanOrEqual(658);
  const websiteCard=page.locator('aside').filter({has:page.getByRole('link',{name:'Gán ảnh hàng loạt',exact:true})});
  const cardBox=(await websiteCard.boundingBox())!;
  for(const name of ['Sửa sản phẩm','Nhập Excel','Gán ảnh hàng loạt']){const box=(await websiteCard.getByRole('link',{name,exact:true}).boundingBox())!;expect(box.y+box.height).toBeLessThanOrEqual(cardBox.y+cardBox.height);}
  await expect(page.locator('[data-dashboard-requests]')).toHaveCount(0);
  await page.screenshot({ path: path.join(artifacts, 'dashboard-quiet.png'), fullPage: true });
  await page.setViewportSize({ width: 2560, height: 1440 });
  expect((await priority.boundingBox())!.width).toBeLessThanOrEqual(1280);
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.screenshot({ path: path.join(artifacts, 'dashboard-quiet-mobile.png'), fullPage: true });
  expect((await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze()).violations).toEqual([]);
  expect(fixture.writes).toEqual([]);
});

test('a clear overview shows an honest empty state without large empty panels', async ({ page }) => {
  await dashboardFixture(page, [...permissions, 'file.read', 'product_variant.read'], 'clear');
  await page.goto('/admin/dashboard');
  await expect(page.getByText('Không có việc cần chú ý lúc này.', { exact: true })).toBeVisible();
  const summary = page.getByRole('navigation', { name: 'Góc nhìn công việc từ Dashboard' });
  await expect(summary.getByRole('link')).toHaveCount(4);
  await expect(summary.getByRole('link', { name: 'Việc của tôi: 0', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Yêu cầu cần theo dõi' })).toHaveCount(0);
});

test('overview uses the shared floating NIA launcher in both report modes and restores focus',async({page})=>{
 const f=await dashboardFixture(page);await page.goto('/admin/dashboard');const trigger=page.getByRole('button',{name:'Mở NIA',exact:true});await expect(trigger).toHaveCount(1);await expect(trigger).toBeInViewport();await expect(page.getByRole('button',{name:'Hỏi NIA',exact:true})).toHaveCount(0);await page.getByRole('button',{name:'Báo cáo chi tiết',exact:true}).click();await expect(trigger).toHaveCount(1);await trigger.click();const dialog=page.getByRole('dialog',{name:'NIA hỗ trợ nhanh'});await expect(dialog).toBeVisible();await dialog.getByRole('button',{name:'Đóng NIA',exact:true}).click();await expect(trigger).toBeFocused();expect(f.writes).toEqual([]);
});

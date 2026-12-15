import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { WEBSITE_PAGES } from '../../../shared/websitePages.cjs';

async function fixture(page: Page) {
  const permissions = ['banner.read', 'banner.create', 'banner.update', 'page_content.read', 'page_content.create', 'page_content.update'];
  const user = { id: 'fixture', display_name: 'Biên tập website', email: 'fixture@example.invalid', status: 'active' };
  await page.addInitScript(state => sessionStorage.setItem('song-thanh-admin-auth', JSON.stringify(state)), { accessToken: 'fixture', refreshToken: 'fixture', user, roles: ['editor'], permissions });
  const state = { failed: false, pages: [] as Array<{ title: string; href: string; type: string }>, products: Array.from({ length: 25 }, (_, i) => ({ title: `Thiết bị ${String(i + 1).padStart(2, '0')}`, href: `/san-pham/thiet-bi-${i}`, type: 'product' })) };
  await page.route('**/*', async route => {
    const request = route.request(), url = new URL(request.url());
    if (url.origin === 'http://localhost:3001' && !url.pathname.startsWith('/api/')) return route.continue();
    if (request.method() !== 'GET') return route.abort();
    const json = (data: unknown) => route.fulfill({ json: { ok: true, data } });
    if (url.pathname.endsWith('/auth/me')) return json({ user, roles: ['editor'], permissions });
    if (url.pathname.endsWith('/public/website-pages')) {
      if (state.failed) return route.fulfill({ status: 503, json: { ok: false } });
      const type = url.searchParams.get('type') || 'page', q = url.searchParams.get('q') || '', p = Number(url.searchParams.get('page') || 1);
      const entries = type === 'product' ? state.products : type === 'service' ? [{ title: 'Bảo trì thiết bị', href: '/dich-vu/bao-tri', type }] : type === 'page' ? [...WEBSITE_PAGES.filter(item => item.banner).map(item => ({ title: item.title, href: item.path, type })), ...state.pages] : [];
      const matches = entries.filter(item => item.title.toLowerCase().includes(q.toLowerCase()));
      return json({ items: matches.slice((p - 1) * 20, p * 20), pagination: { page: p, page_size: 20, total: matches.length } });
    }
    return json({ items: [], pagination: { page: 1, page_size: 100, total: 0 } });
  });
  return state;
}

test('browse, paginate and reopen to find a newly published product without entering a URL', async ({ page }, info) => {
  const state = await fixture(page);
  await page.goto('/admin/banners/new'); await page.locator('#banner-position').click();
  const dialog = page.getByRole('dialog', { name: 'Chọn trang đặt banner' });
  await expect(dialog.getByRole('button', { name: 'So sánh sản phẩm', exact: true })).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Hỗ trợ lựa chọn thiết bị', exact: true })).toBeVisible();
  await dialog.getByRole('group', { name: 'Nhóm trang' }).getByRole('button', { name: 'Sản phẩm', exact: true }).click();
  await expect(dialog.getByRole('button', { name: 'Thiết bị 01', exact: true })).toBeVisible();
  await dialog.getByRole('button', { name: 'Sau', exact: true }).click();
  await dialog.getByRole('button', { name: 'Thiết bị 25', exact: true }).click();
  state.products.unshift({ title: 'Sản phẩm vừa công bố', href: '/san-pham/vua-cong-bo', type: 'product' });
  await page.locator('#banner-position').click();
  await expect(dialog.getByRole('button', { name: 'Sản phẩm vừa công bố', exact: true })).toBeVisible();
  await page.screenshot({ path: info.outputPath('picker-desktop.png') });
  expect((await new AxeBuilder({ page }).include('[role="dialog"]').withTags(['wcag2a', 'wcag2aa']).analyze()).violations).toEqual([]);
  await dialog.getByRole('button', { name: 'Sản phẩm vừa công bố', exact: true }).click();
  await expect(page.locator('#banner-position')).toContainText('Sản phẩm vừa công bố');
  state.pages.push({ title: 'Trang nội dung vừa công bố', href: '/trang-vua-cong-bo', type: 'page' });
  await page.locator('#banner-position').click();
  await dialog.getByRole('group', { name: 'Nhóm trang' }).getByRole('button', { name: 'Trang website', exact: true }).click();
  await dialog.getByRole('button', { name: 'Trang nội dung vừa công bố', exact: true }).click();
  await expect(page.locator('#banner-position')).toContainText('Trang nội dung vừa công bố');
});

test('failure and retry retain a usable picker with keyboard focus restoration', async ({ page }) => {
  const state = await fixture(page); await page.goto('/admin/banners/new');
  state.failed = true; await page.locator('#banner-position').click();
  const dialog = page.getByRole('dialog', { name: 'Chọn trang đặt banner' });
  await expect(dialog.getByRole('alert')).toContainText('Chưa tải được danh sách');
  state.failed = false; await dialog.getByRole('button', { name: 'Thử lại', exact: true }).click();
  await dialog.getByRole('group', { name: 'Nhóm trang' }).getByRole('button', { name: 'Dịch vụ', exact: true }).click();
  await dialog.getByRole('textbox', { name: 'Tìm trong Dịch vụ' }).fill('Bảo trì');
  await dialog.getByRole('button', { name: 'Bảo trì thiết bị', exact: true }).click();
  await page.locator('#banner-position').click(); await page.keyboard.press('Escape');
  await expect(page.locator('#banner-position')).toBeFocused();
});

test('320px mobile can browse and choose a tool page without overflow', async ({ page }, info) => {
  await fixture(page); await page.setViewportSize({ width: 320, height: 640 });
  await page.goto('/admin/banners/new'); await page.locator('#banner-position').click();
  const dialog = page.getByRole('dialog', { name: 'Chọn trang đặt banner' });
  await dialog.getByRole('combobox', { name: 'Nhóm trang' }).selectOption('product');
  await expect(dialog.getByRole('button', { name: 'Thiết bị 01', exact: true })).toBeVisible();
  await page.screenshot({ path: info.outputPath('picker-mobile.png') });
  const box = (await dialog.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0); expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(320); expect(box.y + box.height).toBeLessThanOrEqual(640);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await dialog.getByRole('combobox', { name: 'Nhóm trang' }).selectOption('page');
  await dialog.getByRole('button', { name: 'So sánh sản phẩm', exact: true }).click();
  await expect(page.locator('#banner-position')).toContainText('So sánh sản phẩm');
});

test('CTA selects a named tool page and rejects executable external URLs', async ({ page }) => {
  await fixture(page); await page.goto('/admin/banners/new');
  await page.getByRole('button', { name: 'Thêm nút', exact: true }).click(); await page.locator('#banner-cta-url-0').click();
  const dialog = page.getByRole('dialog', { name: 'Bấm vào sẽ mở trang nào?' });
  await dialog.getByRole('button', { name: 'Hỗ trợ lựa chọn thiết bị', exact: true }).click();
  await expect(page.locator('#banner-cta-url-0')).toContainText('Hỗ trợ lựa chọn thiết bị');
  await page.locator('#banner-cta-url-0').click();
  await dialog.getByRole('button', { name: 'Liên kết khác / website bên ngoài', exact: true }).click();
  await dialog.getByRole('textbox', { name: 'Liên kết tùy chọn' }).fill('javascript:alert(1)');
  await expect(dialog.getByRole('button', { name: 'Dùng liên kết', exact: true })).toBeDisabled();
});

test('admin system pages expose both tool content editors', async ({ page }, info) => {
  await fixture(page); await page.goto('/admin/page-contents?view=system');
  const list = page.getByRole('list', { name: 'Các trang hệ thống' });
  await expect(list.getByRole('link', { name: 'So sánh sản phẩm', exact: true })).toBeVisible();
  await expect(list.getByRole('link', { name: 'Hỗ trợ lựa chọn thiết bị', exact: true })).toBeVisible();
  await page.screenshot({ path: info.outputPath('system-pages.png'), fullPage: true });
  await list.getByRole('link', { name: 'So sánh sản phẩm', exact: true }).click();
  await expect(page).toHaveURL(/template=compare/);
  await expect(page.getByText('Hướng dẫn bổ sung', { exact: true }).first()).toBeVisible();
});

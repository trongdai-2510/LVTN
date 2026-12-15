import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { WEBSITE_PAGES, WEBSITE_MANAGEMENT_SOURCES } from '../../../shared/websitePages.cjs';

async function setup(page: Page) {
  const user = { id: 'editor', display_name: 'Biên tập', email: 'fixture@example.invalid', status: 'active' };
  const permissions = ['page_content.read', 'page_content.create', 'page_content.update', 'product_group.read', 'banner.read', 'file.read'];
  await page.addInitScript(value => sessionStorage.setItem('song-thanh-admin-auth', JSON.stringify(value)), { accessToken: 'fixture', refreshToken: 'fixture', user, permissions, roles: ['editor'] });
  const state = { draftTitle: '', failed: false };
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin === 'http://localhost:3001' && !url.pathname.startsWith('/api/')) return route.continue();
    if (route.request().method() !== 'GET') return route.abort();
    const json = (data: unknown) => route.fulfill({ json: { ok: true, data } });
    if (url.pathname.endsWith('/auth/me')) return json({ user, permissions, roles: ['editor'] });
    if (url.pathname.endsWith('/song-thanh/website-pages')) {
      if (state.failed) return route.fulfill({ status: 503, json: { ok: false } });
      const type = url.searchParams.get('type');
      const items = type === 'product' ? state.draftTitle ? [{ key: 'new-product', title: state.draftTitle, path: '/san-pham/san-pham-moi', state: 'draft', description: 'Sản phẩm mới chưa công bố vẫn quản lý được.', sources: [{ ...WEBSITE_MANAGEMENT_SOURCES.products, href: '/product-groups/new-product' }] }] : []
        : WEBSITE_PAGES.map(item => ({ key: item.path, title: item.title, path: item.path, state: 'structured', description: 'Các nguồn cùng tạo nên trang này.', sources: item.sources.map(key => WEBSITE_MANAGEMENT_SOURCES[key]) }));
      return json({ items, pagination: { page: 1, page_size: 20, total: items.length } });
    }
    return json({ items: [], pagination: { page: 1, page_size: 100, total: 0 } });
  });
  return state;
}

test('management map identifies every fixed page, source permissions and newly created draft products', async ({ page }, info) => {
  const state = await setup(page);
  await page.goto('/admin/page-contents?view=map');
  await page.getByRole('button', { name: /Trang chủ/ }).last().click();
  await expect(page.getByText('Đang tải nội dung...', { exact: true })).toHaveCount(0);
  await expect(page.locator('[data-page-content-ready]')).toHaveAttribute('aria-busy', 'false');
  const sources = page.getByRole('list', { name: 'Các phần của Trang chủ' });
  await expect(sources.getByText('Bố cục và nội dung trang chủ', { exact: true })).toBeVisible();
  await expect(sources.getByText(/Tài khoản chưa có quyền/).first()).toBeVisible();
  await expect(sources.getByRole('link', { name: 'Mở quản lý', exact: true }).first()).toHaveAttribute('href', /banners|product-groups/);
  await page.getByRole('combobox', { name: 'Loại trang website' }).selectOption('product');
  await expect(page.getByText('Chưa có nội dung phù hợp.', { exact: false })).toBeVisible();
  state.draftTitle = 'Sản phẩm mới chưa công bố';
  await page.getByRole('button', { name: 'Cập nhật danh sách' }).click();
  await page.getByRole('button', { name: /Sản phẩm mới chưa công bố/ }).click();
  await expect(page.getByRole('list', { name: 'Các phần của Sản phẩm mới chưa công bố' }).getByRole('link', { name: 'Mở quản lý' })).toHaveAttribute('href', '/admin/product-groups/new-product');
  await expect(page.getByText('Bản nháp / chưa công bố', { exact: false })).toBeVisible();
  const axe = await new AxeBuilder({ page }).include('[data-website-management-map]').withTags(['wcag2a', 'wcag2aa']).analyze();
  expect(axe.violations).toEqual([]);
  await page.screenshot({ path: info.outputPath('management-map.png'), fullPage: true });
});

test('management map retries failures and works at 320px; capability document has a real editor', async ({ page }, info) => {
  const state = await setup(page);
  await page.setViewportSize({ width: 320, height: 740 });
  state.failed = true;
  await page.goto('/admin/page-contents?view=map');
  await expect(page.getByRole('button', { name: 'Thử tải lại' })).toBeVisible();
  state.failed = false; await page.getByRole('button', { name: 'Thử tải lại' }).click();
  await page.getByRole('button', { name: /Hồ sơ năng lực/ }).last().click();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: info.outputPath('management-map-mobile.png'), fullPage: true });
  await page.goto('/admin/page-contents/new?template=capability-profile');
  await expect(page.getByRole('heading', { name: 'Tài liệu hồ sơ năng lực', exact: true })).toBeVisible();
  await expect(page.locator('[data-capability-document]').getByText('Tệp PDF', { exact: true })).toBeVisible();
});

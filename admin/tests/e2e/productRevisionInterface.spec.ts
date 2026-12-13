import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';

const groupId = '91000000-0000-4000-8000-000000000001';
const secondId = '91000000-0000-4000-8000-000000000002';
const thirdId = '91000000-0000-4000-8000-000000000003';
const revisionId = '92000000-0000-4000-8000-000000000001';
const artifacts = path.resolve(__dirname, '../../tmp/qa-artifacts/interface-previews');
type Draft = { id: string; product_group_id: string; product_name: string; model_code: string | null; change_kind: string; author_name: string; is_stale: boolean; submitted_at: string; status: string; base_snapshot: Record<string, unknown>; patch: Record<string, unknown> };

async function fixture(page: Page, superAdmin = true) {
  const session = { accessToken: 'review-interface', refreshToken: 'review-refresh', user: { id: 'review-user', email: 'review@example.invalid', display_name: 'Super Admin', status: 'active' }, roles: [superAdmin ? 'super_admin' : 'product_admin'], permissions: ['product_group.read', 'product_group.update', 'product_variant.read', 'product_variant.update', 'product_category.read', 'brand.read'] };
  const rootCategory = '93000000-0000-4000-8000-000000000001', category = '93000000-0000-4000-8000-000000000002', brand = '93000000-0000-4000-8000-000000000003';
  const group: Record<string, unknown> = { id: groupId, name: 'Ổ cắm máy tính', slug: 'o-cam-may-tinh', category_level_1_id: rootCategory, category_id: category, brand_id: brand, status: 'active', review_status: 'approved', publish_status: 'published', short_description: 'Thông tin hiện tại', detailed_description: '', thumbnail_file_id: '95000000-0000-4000-8000-000000000001', sort_order: 0, updated_at: '2026-12-06T03:00:00.000Z' };
  const revisions: Draft[] = [
    { id: revisionId, product_group_id: groupId, product_name: 'Ổ cắm máy tính', model_code: null, change_kind: 'product', author_name: 'Super Admin', is_stale: false, submitted_at: '2026-12-06T03:00:00Z', status: 'pending_review', base_snapshot: { name: 'Ổ cắm máy tính' }, patch: { name: 'Ổ cắm máy tính đã chỉnh' } },
    { id: '92000000-0000-4000-8000-000000000002', product_group_id: secondId, product_name: 'Bộ điều khiển đèn', model_code: 'ST-20', change_kind: 'variant.update', author_name: 'Nhân viên sản phẩm', is_stale: false, submitted_at: '2026-12-06T03:10:00Z', status: 'pending_review', base_snapshot: {}, patch: {} },
    { id: '92000000-0000-4000-8000-000000000003', product_group_id: thirdId, product_name: 'Model cần đối chiếu', model_code: 'S18CC31RJ5E', change_kind: 'variant.update', author_name: 'Super Admin', is_stale: true, submitted_at: '2026-12-06T03:20:00Z', status: 'pending_review', base_snapshot: { variant: { id: '94000000-0000-4000-8000-000000000001', variant_name: 'Tên cũ', model_code: 'S18CC31RJ5E' }, rows: [] }, patch: { child_edit: { kind: 'variant.update', variant_id: '94000000-0000-4000-8000-000000000001', values: { variant_name: 'Tên mới' } } } }
  ];
  const writes: Array<{ path: string; body: Record<string, unknown> }> = [], unexpected: string[] = [];
  let race = false;
  await page.addInitScript((auth) => sessionStorage.setItem('song-thanh-admin-auth', JSON.stringify(auth)), session);
  await page.route('**/*', async (route) => {
    const request = route.request(), url = new URL(request.url());
    if (url.origin === 'http://localhost:3001' && !url.pathname.startsWith('/api/')) return route.continue();
    const pathname = url.pathname.replace(/^\/api/, '');
    const json = (data: unknown) => route.fulfill({ json: { ok: true, data } });
    if (pathname === '/auth/me') return json(session);
    if (pathname === '/public/site-shell') return json({});
    if (!pathname.startsWith('/song-thanh/')) { unexpected.push(request.url()); return route.abort(); }
    const body = request.postData() ? request.postDataJSON() : null;
    if (request.method() !== 'GET') writes.push({ path: pathname, body });
    if (pathname.endsWith('/revisions/pending')) {
      const q = url.searchParams.get('q')?.toLocaleLowerCase() ?? '';
      const items = revisions.filter((item) => item.status === 'pending_review' && item.product_name.toLocaleLowerCase().includes(q));
      return json({ items, pagination: { total: items.length, page: 1, page_size: 20 } });
    }
    if (pathname.endsWith('/decision')) {
      const item = revisions.find((row) => pathname.includes(row.id));
      if (!item) throw new Error('Unexpected revision in fixture');
      if (body?.decision === 'publish' && (item.is_stale || race && item.product_group_id === secondId)) {
        item.is_stale = true;
        return route.fulfill({ status: 409, json: { ok: false, error: { code: 'PRODUCT_REVISION_STALE', message: 'Source changed' } } });
      }
      item.status = body?.decision === 'reject' ? 'rejected' : 'published';
      if (item.product_group_id === groupId && item.status === 'published') Object.assign(group, item.patch, { updated_at: '2026-12-06T04:00:00.000Z' });
      return json({ revision: item });
    }
    if (pathname.endsWith('/revisions')) return json({ items: revisions.filter((item) => pathname.includes(item.product_group_id)) });
    if (pathname === `/song-thanh/product-groups/${groupId}`) {
      if (request.method() === 'PUT') {
        const item = { ...revisions[0], id: '92000000-0000-4000-8000-000000000004', status: 'pending_review', is_stale: false, patch: { name: String(body?.name) } };
        revisions.push(item);
        return json({ product_group: group, revision: item });
      }
      return json({ product_group: group, dependency_counts: { active_variants: 1, active_specs: 1 }, images: [], technical_documents: [] });
    }
    if (pathname === `/song-thanh/product-groups/${thirdId}`) return json({ product_group: { ...group, id: thirdId, name: 'Model cần đối chiếu' }, dependency_counts: { active_variants: 1, active_specs: 1 }, images: [] });
    if (pathname.endsWith('/product-categories')) return json({ items: [{ id: rootCategory, name: 'Thiết bị điện', level: 1, parent_id: null, status: 'active' }, { id: category, name: 'Ổ cắm', level: 2, parent_id: rootCategory, status: 'active' }], pagination: { total: 2, page: 1, page_size: 100 } });
    if (pathname.endsWith('/brands')) return json({ items: [{ id: brand, name: 'Song Thành', status: 'active' }], pagination: { total: 1, page: 1, page_size: 100 } });
    if (request.method() !== 'GET') { unexpected.push(`${request.method()} ${pathname}`); return route.abort(); }
    return json({ items: [], total: 0, unread_count: 0, pagination: { total: 0, page: 1, page_size: 20 } });
  });
  return { writes, unexpected, revisions, changeDuringReview: () => { race = true; } };
}

test('bulk publication requires confirmation, excludes stale drafts and reports a concurrent change per record', async ({ page }) => {
  const api = await fixture(page);
  api.changeDuringReview();
  await page.goto('/admin/product-revisions');
  await expect(page.getByRole('heading', { name: 'Bản sửa chưa công bố' })).toBeVisible();
  await expect(page.getByLabel('Chọn bản sửa 3: Model cần đối chiếu')).toBeDisabled();
  await page.getByLabel('Chọn các bản sửa có thể công bố').check();
  await page.getByRole('button', { name: 'Công bố 2 bản sửa', exact: true }).click();
  expect(api.writes).toHaveLength(0);
  await page.getByRole('dialog').getByRole('button', { name: 'Hủy', exact: true }).click();
  expect(api.writes).toHaveLength(0);
  await page.getByRole('button', { name: 'Công bố 2 bản sửa', exact: true }).click();
  await page.getByRole('button', { name: 'Xác nhận công bố', exact: true }).click();
  const result = page.getByRole('region', { name: 'Kết quả công bố' });
  await expect(result).toContainText('Đã công bố 1/2 bản sửa');
  await expect(result).toContainText('Bộ điều khiển đèn: Dữ liệu đã đổi. Cần đối chiếu lại.');
  expect(api.writes).toHaveLength(2);
  await expect(page.getByLabel('Danh sách bản sửa').getByText('Ổ cắm máy tính', { exact: true })).toHaveCount(0);
  await mkdir(artifacts, { recursive: true });
  await page.screenshot({ path: path.join(artifacts, 'product-revision-queue.png'), fullPage: true });
  const axe = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze();
  expect(axe.violations).toEqual([]);
  for (const width of [320, 390, 768]) { await page.setViewportSize({ width, height: 844 }); expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width); }
  expect(api.unexpected).toEqual([]);
});

test('a product editor cannot open the Super Admin publication queue', async ({ page }) => {
  const api = await fixture(page, false);
  await page.goto('/admin/product-revisions');
  await expect(page.getByRole('alert').filter({ hasText: 'Chỉ Super Admin' })).toBeVisible();
  await expect(page.getByRole('button', { name: /Công bố/ })).toHaveCount(0);
  expect(api.writes).toHaveLength(0);
});

test('Super Admin can save and publish a live product in one explicit action', async ({ page }) => {
  const api = await fixture(page);
  await page.goto(`/admin/product-groups/${groupId}`);
  const name = page.getByLabel('Tên sản phẩm', { exact: true });
  await expect(name).toHaveValue('Ổ cắm máy tính');
  await name.fill('Ổ cắm máy tính hoàn thiện');
  await page.getByRole('button', { name: 'Lưu và công bố', exact: true }).click();
  await expect(page.getByText('Đã lưu và công bố thay đổi.', { exact: true })).toBeVisible();
  await expect(name).toHaveValue('Ổ cắm máy tính hoàn thiện');
  expect(api.writes.map((write) => write.body.decision ?? 'save')).toEqual(['save', 'publish']);
  expect(api.unexpected).toEqual([]);
});

test('a stale revision offers a recovery link and rejection only asks for a reason in its dialog', async ({ page }) => {
  const api = await fixture(page);
  await page.goto(`/admin/product-groups/${thirdId}`);
  const revisions = page.getByRole('region', { name: 'Bản sửa sản phẩm' });
  await expect(revisions.getByRole('button', { name: 'Đưa thay đổi lên website' })).toBeDisabled();
  await expect(revisions.getByRole('link', { name: 'Mở nội dung hiện tại để chỉnh lại' })).toHaveAttribute('href', '/admin/product-variants/94000000-0000-4000-8000-000000000001');
  await expect(revisions.getByRole('textbox')).toHaveCount(0);
  await revisions.getByRole('button', { name: 'Bỏ bản thay đổi này', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('button', { name: 'Bỏ thay đổi', exact: true })).toBeDisabled();
  await dialog.getByLabel('Vì sao bỏ thay đổi này?').fill('Đã có dữ liệu mới, cần đối chiếu lại.');
  await dialog.getByRole('button', { name: 'Bỏ thay đổi', exact: true }).click();
  await expect(revisions.getByText('Đã bỏ thay đổi này', { exact: false })).toBeVisible();
  expect(api.writes).toHaveLength(1);
  expect(api.writes[0].body.decision).toBe('reject');
  expect(api.unexpected).toEqual([]);
});

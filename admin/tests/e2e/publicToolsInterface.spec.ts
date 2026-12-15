import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import type { ComparisonReference } from '../../../frontend/src/features/product-comparison/comparisonState';

// Intercept public APIs so interface checks never write catalog or quote data.

const groupId = 'a1000000-0000-4000-8000-000000000001',
  categoryId = 'a2000000-0000-4000-8000-000000000001';
const ids = [1, 2, 3, 4].map(
  (index) => `a3000000-0000-4000-8000-${String(index).padStart(12, '0')}`,
);
const codes = ['S18CC31RJ5E', 'S18CC32RJ5E', 'S18CC33RJ5E', 'S18CC34RJ5E'];
const image = {
  id: 'a4000000-0000-4000-8000-000000000001',
  url: '/__qa_device.svg',
  original_filename: 'device.svg',
  mime_type: 'image/svg+xml',
};
const group = {
  id: groupId,
  name: 'Ổ cắm máy tính',
  slug: 'o-cam-may-tinh',
  category_id: categoryId,
  brand_name: 'Song Thành',
  thumbnail_file: image,
  model_code_summary: {
    count: 4,
    codes: ids.map((id, index) => ({ id, code: codes[index] })),
  },
};
const variants = ids.map((id, index) => ({
  id,
  product_group_id: groupId,
  model_code: codes[index],
  variant_name: `Ổ cắm ${index + 2} ổ`,
  public_price_mode: 'contact_for_quote',
  public_price_amount: null,
  sort_order: index,
  spec_groups: [],
  highlight_specs: [],
  sku: 'INTERNAL-NOT-EXPOSED',
}));
const refs = (count = 2): ComparisonReference[] =>
  ids.slice(0, count).map((id) => ({ scope: 'variant', id }));
const artifacts = path.resolve(
  __dirname,
  '../../tmp/qa-artifacts/public-tools-previews',
);

async function fixture(page: Page, initial: ComparisonReference[] = []) {
  const requests: {
      path: string;
      method: string;
      body: Record<string, unknown>;
    }[] = [],
    unexpected: string[] = [],
    errors: string[] = [];
  let comparisonOffline = false,
    selectionOffline = false,
    stale = false,
    unavailable: string | null = null;
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (
      message.type() === 'error' &&
      !/Failed to load resource/.test(message.text())
    )
      errors.push(message.text());
  });
  await page.addInitScript((items) => {
    if (sessionStorage.getItem('qa-public-tools-initialized')) return;
    sessionStorage.setItem('song-thanh:compare-items', JSON.stringify(items));
    sessionStorage.removeItem('song-thanh:quote-request-items');
    sessionStorage.setItem('qa-public-tools-initialized', '1');
  }, initial);
  await page.route('**/__qa_device.svg', (route) =>
    route.fulfill({
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="150" height="180"><rect x="30" y="8" width="90" height="162" rx="8" fill="#e8edf1" stroke="#8796a5"/><rect x="40" y="22" width="70" height="55" rx="5" fill="#fcfdff" stroke="#c6d1db"/><circle cx="62" cy="48" r="5" fill="#263b4c"/><circle cx="88" cy="48" r="5" fill="#263b4c"/><rect x="40" y="92" width="70" height="55" rx="5" fill="#fcfdff" stroke="#c6d1db"/><circle cx="62" cy="118" r="5" fill="#263b4c"/><circle cx="88" cy="118" r="5" fill="#263b4c"/></svg>',
    }),
  );
  await page.route('**/public/**', async (route) => {
    const req = route.request(),
      url = new URL(req.url()),
      pathname = url.pathname,
      method = req.method(),
      body =
        req.postData() &&
        req.headers()['content-type']?.includes('application/json')
          ? req.postDataJSON()
          : {};
    requests.push({ path: pathname, method, body });
    const json = (data: unknown) => route.fulfill({ json: { ok: true, data } }),
      offline = () =>
        route.fulfill({
          status: 503,
          json: {
            ok: false,
            error: { code: 'QA_UNAVAILABLE', message: 'Unavailable' },
          },
        });
    if (
      !['GET', 'HEAD'].includes(method) &&
      ![
        '/public/product-comparison/resolve',
        '/public/product-selection/match',
        '/public/site-views',
      ].includes(pathname)
    ) {
      unexpected.push(`${method} ${pathname}`);
      return route.abort();
    }
    if (pathname === '/public/product-comparison/resolve') {
      if (comparisonOffline) return offline();
      const requested = (body.items ?? []) as ComparisonReference[],
        available = requested.filter((ref) => ref.id !== unavailable);
      const items = available.map((ref) => ({
        ...ref,
        product_group_id: groupId,
        product_variant_id: ref.scope === 'variant' ? ref.id : null,
        model_code: ref.scope === 'variant' ? codes[ids.indexOf(ref.id)] : null,
        variant_name: null,
        name: group.name,
        slug: group.slug,
        category_id: categoryId,
        category_name: 'Ổ cắm',
        brand_name: group.brand_name,
        thumbnail_file: image,
        scope_label: 'Thông tin chung',
        source_complete: true,
      }));
      return json({
        items,
        unavailable: requested
          .filter((ref) => ref.id === unavailable)
          .map((ref) => ({ ...ref, reason: 'not_public' })),
        cross_category_warning: null,
        notice: null,
        rows: [
          {
            key: 'current',
            section: 'Thông số điện',
            label: 'Dòng định mức',
            different: items.length > 1,
            cells: items.map((item, index) => ({
              text: `${index ? 20 : 16} A`,
              conflict: false,
              sources: [
                {
                  id: `current-${item.id}`,
                  kind: 'attribute',
                  label: 'Dòng điện',
                  value: `${index ? 20 : 16}A`,
                  status: 'verified',
                },
              ],
            })),
          },
          {
            key: 'voltage',
            section: 'Thông số điện',
            label: 'Điện áp định mức',
            different: false,
            cells: items.map((item) => ({
              text: '230 V AC',
              conflict: false,
              sources: [
                {
                  id: `voltage-${item.id}`,
                  kind: 'attribute',
                  label: 'Điện áp',
                  value: '230V AC',
                  status: 'verified',
                },
              ],
            })),
          },
          {
            key: 'ip',
            section: 'Điều kiện sử dụng',
            label: 'Cấp bảo vệ IP',
            different: items.length > 1,
            cells: items.map((item, index) => ({
              text: index ? '' : 'IP44',
              conflict: false,
              sources: index
                ? []
                : [
                    {
                      id: `ip-${item.id}`,
                      kind: 'attribute',
                      label: 'Cấp IP',
                      value: 'IP44',
                      status: 'verified',
                    },
                  ],
            })),
          },
        ],
      });
    }
    if (pathname === '/public/product-categories')
      return json({
        items: [
          {
            id: categoryId,
            name: 'Ổ cắm & công tắc',
            slug: 'o-cam',
            parent_id: null,
          },
          {
            id: 'a2000000-0000-4000-8000-000000000002',
            name: 'Thiết bị đóng cắt',
            slug: 'dong-cat',
            parent_id: null,
          },
          {
            id: 'a2000000-0000-4000-8000-000000000003',
            name: 'Bộ nguồn',
            slug: 'bo-nguon',
            parent_id: null,
          },
        ],
      });
    if (pathname.endsWith('/profile'))
      return json({
        category_id: categoryId,
        revision_id: 'rev-1',
        profile_token: stale ? 'profile-new' : 'profile-v1',
        version: 2,
        inherited: false,
        profile: {
          schema_version: 1,
          mode: 'guided',
          title: 'Chọn ổ cắm theo nhu cầu',
          description: 'Xác định dòng điện và điều kiện nơi lắp đặt.',
          use_cases: [
            { key: 'indoor', label: 'Trong nhà', help: '' },
            {
              key: 'outdoor',
              label: 'Ngoài trời',
              help: 'Cần kiểm tra độ ẩm và mức bảo vệ tại vị trí lắp.',
            },
          ],
          attributes: [
            {
              key: 'rated_current',
              label: 'Dòng định mức',
              type: 'number',
              allowed_units: ['A', 'mA'],
            },
            { key: 'ip', label: 'Cấp bảo vệ IP', type: 'enum' },
          ],
          questions: [
            {
              key: 'current',
              attribute_key: 'rated_current',
              label: 'Dòng điện cần dùng',
              help: 'Đối chiếu dòng điện theo thiết bị sử dụng; chưa xác định có thể để trống.',
              operator: 'min',
              unit: 'A',
              required: true,
              severity: 'hard',
            },
            {
              key: 'protection',
              attribute_key: 'ip',
              label: 'Cấp bảo vệ yêu cầu',
              help: 'Chọn cấp bảo vệ theo vị trí lắp đặt.',
              operator: 'eq',
              unit: '',
              options: ['IP44', 'IP65'],
              required: false,
              severity: 'preference',
            },
          ],
        },
      });
    if (pathname === '/public/product-selection/match') {
      if (stale && body.profile_token === 'profile-v1')
        return route.fulfill({
          status: 409,
          json: {
            ok: false,
            error: { code: 'SELECTION_CONFIG_STALE', message: 'Changed' },
          },
        });
      if (selectionOffline) return offline();
      const allItems = ['pass', 'unknown', 'fail'].map((status, index) => ({
        product_group_id: groupId,
        product_variant_id: ids[index],
        model_code: codes[index],
        variant_name: null,
        name: group.name,
        slug: group.slug,
        category_id: categoryId,
        brand_name: group.brand_name,
        thumbnail_file: image,
        category_profile_override: false,
        status,
        criteria: [
          {
            key: 'rated_current',
            question_key: 'current',
            state: status,
            reason:
              status === 'pass'
                ? 'VERIFIED_CONDITION_PASSED'
                : status === 'unknown'
                  ? 'MISSING_VERIFIED_DATA'
                  : 'VERIFIED_CONDITION_FAILED',
            severity: 'hard',
            source_ids: [],
          },
        ],
        missing_answers: [],
        verified_conditions: status === 'pass' ? 1 : 0,
        source_complete: true,
        evidence: [
          {
            id: `source-${index}`,
            kind: 'attribute',
            label: 'Dòng định mức',
            value: `${index === 2 ? 10 : 16} A`,
            status: status === 'unknown' ? 'unverified' : 'verified',
          },
          {
            id: `ip-${index}`,
            kind: 'attribute',
            label: 'Cấp bảo vệ',
            value: 'IP44',
            status: 'verified',
          },
        ],
        evidence_total: 2,
      }));
      const items =
        body.status === 'all'
          ? allItems
          : allItems.filter((item) => item.status === body.status);
      return json({
        category_id: categoryId,
        profile_token: body.profile_token,
        profile_revision_id: 'rev-1',
        ruleset_version: 2,
        mode: body.profile_token === 'basic' ? 'basic' : 'guided',
        counts: { pass: 1, unknown: 1, fail: 1 },
        items,
        pagination: { page: 1, page_size: 10, total: items.length },
        notice:
          'Kết quả đối chiếu các điều kiện đã nhập với nguồn hiện có. Cần xác nhận datasheet và điều kiện sử dụng.',
      });
    }
    if (pathname === '/public/product-groups')
      return json({
        items: url.searchParams.get('q')?.includes('không thấy') ? [] : [group],
        pagination: { page: 1, page_size: 6, total: 1 },
      });
    if (pathname === `/public/product-groups/${group.slug}`)
      return json({
        product_group: group,
        variants,
        brand: null,
        images: [],
        highlight_specs: [],
        shared_spec_groups: [],
        technical_documents: [],
      });
    return json({
      items: [],
      suggestions: [],
      company_info: null,
      social_links: [],
      header_menu: null,
    });
  });
  await mkdir(artifacts, { recursive: true });
  return {
    requests,
    unexpected,
    errors,
    setComparisonOffline: (value: boolean) => {
      comparisonOffline = value;
    },
    setSelectionOffline: (value: boolean) => {
      selectionOffline = value;
    },
    makeStale: () => {
      stale = true;
    },
    unpublish: (id: string) => {
      unavailable = id;
    },
  };
}

async function preview(page: Page, name: string) {
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
  await page.screenshot({
    path: path.join(artifacts, name + '.png'),
    fullPage: true,
  });
}
async function chooseNeeds(page: Page) {
  await page.getByLabel('Dòng điện cần dùng', { exact: true }).fill('12');
  await page
    .getByLabel('Cấp bảo vệ yêu cầu', { exact: true })
    .selectOption('IP44');
}

for (const width of [320, 1440]) {
  test(`quote notifications reuse one popup, keep drafts on error and show icon-only feedback at ${width}px`, async ({ page }) => {
    const f = await fixture(page, refs(1));
    await page.setViewportSize({ width, height: 900 });
    await page.route('https://www.google.com/recaptcha/api.js?**', route => route.fulfill({ contentType: 'text/javascript', body: 'window.grecaptcha={ready:function(cb){cb()},execute:function(){return Promise.resolve("qa-fixture-token")}};' }));
    let fail = true, submits = 0;
    await page.route('**/public/quote-requests', route => {
      submits++;
      return route.fulfill(fail ? { status: 503, json: { ok: false, error: { code: 'QA_UNAVAILABLE', message: 'Fixture unavailable' } } }
        : { json: { ok: true, data: { id: 'fixture-quote' } } });
    });
    await page.goto('/san-pham/so-sanh');
    await expect(page.getByRole('region', { name: 'Bảng so sánh thông số', exact: true })).toHaveAttribute('aria-busy', 'false');
    await page.getByRole('table').getByRole('button', { name: 'Yêu cầu báo giá', exact: true }).click();
    const quote = page.getByRole('dialog', { name: 'Danh sách yêu cầu', exact: true });
    await quote.waitFor({ state: 'visible', timeout: 10000 }).catch(() => { throw new Error(`Quote dialog failed: ${JSON.stringify(f.errors)}`); });
    await quote.locator('#quote-full-name').fill('Khách kiểm tra');
    await quote.locator('#quote-phone').fill('0901234567');
    await quote.locator('#quote-email').fill('fixture@example.invalid');
    await quote.getByRole('button', { name: 'Gửi yêu cầu', exact: true }).click();
    await expect(quote.getByRole('alert', { name: 'Chưa thể hoàn tất yêu cầu.' })).toBeVisible();
    await expect(page.getByRole('dialog')).toHaveCount(1);
    await expect(quote.locator('[data-feedback-embedded] svg')).toHaveCount(1);
    await expect(quote.getByText('Kiểm tra lại thông tin bắt buộc hoặc thử lại sau.', { exact: true })).toHaveCount(0);
    await quote.getByRole('button', { name: 'Đã hiểu', exact: true }).click();
    await expect(quote.locator('#quote-full-name')).toHaveValue('Khách kiểm tra');
    await expect(quote.locator('#quote-email')).toHaveValue('fixture@example.invalid');
    fail = false;
    await quote.getByRole('button', { name: 'Gửi yêu cầu', exact: true }).click();
    await expect(quote.getByRole('status', { name: 'Yêu cầu đã được ghi nhận.' })).toBeVisible();
    await expect(page.getByRole('dialog')).toHaveCount(1);
    await page.screenshot({ path: path.join(artifacts, `quote-popup-${width}.png`) });
    expect((await new AxeBuilder({ page }).include('[data-quote-dialog]').withTags(['wcag2a', 'wcag2aa']).analyze()).violations).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await quote.getByRole('button', { name: 'Đã hiểu', exact: true }).click();
    await expect(quote).toHaveCount(0);
    expect(submits).toBe(2);
  });
}

for (const variantCount of [0, 1]) {
  test(`a product with ${variantCount} public models is added without flashing a model dialog`, async ({ page }) => {
    await fixture(page);
    await page.addInitScript(() => {
      const show = HTMLDialogElement.prototype.showModal;
      (window as unknown as { modelDialogOpens: number }).modelDialogOpens = 0;
      HTMLDialogElement.prototype.showModal = function () {
        if (this.querySelector('h2')?.textContent === 'Chọn biến thể') (window as unknown as { modelDialogOpens: number }).modelDialogOpens++;
        return show.call(this);
      };
    });
    await page.route(`**/public/product-groups/${group.slug}`, async route => {
      await new Promise(resolve => setTimeout(resolve, 400));
      return route.fulfill({ json: { ok: true, data: { product_group: group, variants: variants.slice(0, variantCount) } } });
    });
    await page.goto('/san-pham/so-sanh');
    await page.getByRole('button', { name: 'Thêm model', exact: true }).click();
    await page.getByRole('textbox', { name: 'Tìm tên sản phẩm hoặc mã model' }).fill('ổ cắm');
    await page.getByRole('button', { name: 'Chọn model của Ổ cắm máy tính', exact: true }).click();
    await expect(page.getByRole('dialog', { name: 'Chọn biến thể', exact: true })).toHaveCount(0);
    await expect.poll(() => page.evaluate(() => JSON.parse(sessionStorage.getItem('song-thanh:compare-items') || '[]')))
      .toEqual([{ scope: variantCount ? 'variant' : 'group', id: variantCount ? ids[0] : groupId }]);
    await expect(page.getByRole('dialog', { name: 'Chọn biến thể', exact: true })).toHaveCount(0);
    expect(await page.evaluate(() => (window as unknown as { modelDialogOpens: number }).modelDialogOpens)).toBe(0);
  });
}

test('comparison preserves the current category when API rejects a different-category addition', async ({ page }) => {
  await fixture(page, refs());
  await page.route('**/public/product-comparison/resolve', async route => {
    const body = route.request().postDataJSON();
    if (body.items.length > 2) return route.fulfill({ status: 409, json: { ok: false, error: { code: 'COMPARISON_CATEGORY_MISMATCH', message: 'Cùng danh mục' } } });
    return route.fallback();
  });
  await page.goto('/san-pham/so-sanh');
  await expect(page.getByRole('table')).toBeVisible();
  await page.getByRole('button', { name: 'Thêm model', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Chọn model so sánh' });
  await dialog.getByRole('textbox').fill('S18');
  await dialog.getByRole('button', { name: codes[2], exact: true }).click();
  await expect(dialog.getByRole('alert', { name: 'Khác danh mục đang so sánh' })).toBeVisible();
  await expect(dialog.getByRole('status', { name: 'Đã thêm vào so sánh' })).toHaveCount(0);
  const saved = await page.evaluate(() => JSON.parse(sessionStorage.getItem('song-thanh:compare-items') || '[]'));
  expect(saved).toEqual(refs());
});

test('comparison search includes sibling categories under the selected website main category', async ({ page }) => {
  await fixture(page, refs(1));
  const sibling = { ...group, id: 'a1000000-0000-4000-8000-000000000002', name: 'Cáp điện cùng mục Dây dẫn', slug: 'cap-dien-cung-muc', category_id: 'a2000000-0000-4000-8000-000000000002', category_level_1_id: categoryId };
  const unrelated = { ...sibling, id: 'a1000000-0000-4000-8000-000000000003', name: 'Đèn LED khác mục', category_level_1_id: 'a2000000-0000-4000-8000-000000000003' };
  await page.route('**/public/product-groups?**', route => route.fulfill({ json: { ok: true, data: { items: [sibling, unrelated] } } }));
  await page.goto('/san-pham/so-sanh');
  await expect(page.getByRole('table')).toBeVisible();
  await page.getByRole('button', { name: 'Thêm model', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Chọn model so sánh', exact: true });
  await expect(dialog.getByRole('button', { name: 'Chọn model của ' + sibling.name })).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Chọn model của ' + unrelated.name })).toHaveCount(0);
});

test('closing the model picker cancels a pending addition instead of saving a late response', async ({ page }) => {
  await fixture(page);
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  let started!: () => void;
  const requestStarted = new Promise<void>(resolve => { started = resolve; });
  await page.route('**/public/product-comparison/resolve', async route => {
    started(); await held;
    try { await route.fallback(); } catch { /* The browser has canceled this read-only request. */ }
  });
  await page.goto('/san-pham/so-sanh');
  await page.getByRole('button', { name: 'Thêm model', exact: true }).click();
  await page.getByRole('textbox', { name: 'Tìm tên sản phẩm hoặc mã model' }).fill('ổ cắm');
  await page.getByRole('button', { name: 'Chọn model của Ổ cắm máy tính', exact: true }).click();
  const picker = page.getByRole('dialog', { name: 'Chọn biến thể', exact: true });
  await picker.getByRole('button').filter({ hasText: codes[0] }).click();
  await requestStarted;
  const canceled = page.waitForEvent('requestfailed', { predicate: request => request.url().includes('/product-comparison/resolve') });
  await picker.getByRole('button', { name: 'Đóng chọn model' }).click();
  await canceled; release();
  await expect(picker).toHaveCount(0);
  expect(await page.evaluate(() => JSON.parse(sessionStorage.getItem('song-thanh:compare-items') || '[]'))).toEqual([]);
});

for (const width of [320, 1440]) {
  test(`model choices and error feedback remain clear and accessible at ${width}px`, async ({ page }) => {
    const f = await fixture(page);
    await page.setViewportSize({ width, height: 900 });
    await page.route('**/public/product-comparison/resolve', route => {
      if (route.request().postDataJSON().items.length > 1) return route.fulfill({ status: 409, json: { ok: false, error: { code: 'COMPARISON_CATEGORY_MISMATCH', message: 'Different main category' } } });
      return route.fallback();
    });
    await page.goto('/san-pham/so-sanh');
    await page.getByRole('button', { name: 'Thêm model', exact: true }).click();
    await page.getByRole('textbox', { name: 'Tìm tên sản phẩm hoặc mã model' }).fill('ổ cắm');
    await page.getByRole('dialog', { name: 'Chọn model so sánh', exact: true }).getByRole('button', { name: codes[0], exact: true }).click();
    await expect(page.getByRole('status', { name: 'Đã thêm vào so sánh', exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Chọn model của Ổ cắm máy tính', exact: true }).click();
    const picker = page.getByRole('dialog', { name: 'Chọn biến thể', exact: true });
    await expect(picker.getByRole('button', { name: 'Đóng chọn model' })).toBeFocused();
    await picker.getByRole('button').filter({ hasText: codes[1] }).click();
    await expect(picker.getByRole('alert', { name: 'Khác danh mục đang so sánh' })).toBeVisible();
    await expect(picker.getByRole('status', { name: 'Đã thêm vào so sánh' })).toHaveCount(0);
    await page.screenshot({ path: path.join(artifacts, `model-picker-error-${width}.png`) });
    const box = (await picker.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0); expect(box.x + box.width).toBeLessThanOrEqual(width);
    expect(box.y).toBeGreaterThanOrEqual(0); expect(box.y + box.height).toBeLessThanOrEqual(900);
    expect((await new AxeBuilder({ page }).include('dialog[open]').withTags(['wcag2a', 'wcag2aa']).analyze()).violations).toEqual([]);
    await page.keyboard.press('Escape');
    await expect(picker).toHaveCount(0);
    expect(f.errors).toEqual([]);
  });
}

test('a detail response for another product cannot be saved as this product or reported as a duplicate', async ({ page }) => {
  await fixture(page);
  await page.route(`**/public/product-groups/${group.slug}`, route => route.fulfill({ json: { ok: true, data: { product_group: { ...group, id: 'a1000000-0000-4000-8000-000000000099' }, variants } } }));
  await page.goto('/san-pham/so-sanh');
  await page.getByRole('button', { name: 'Thêm model', exact: true }).click();
  await page.getByRole('textbox', { name: 'Tìm tên sản phẩm hoặc mã model' }).fill('ổ cắm');
  await page.getByRole('button', { name: 'Chọn model của Ổ cắm máy tính', exact: true }).click();
  await expect(page.getByRole('alert', { name: 'Thông tin sản phẩm đã thay đổi' })).toBeVisible();
  await expect(page.getByText('Mã này đã được chọn', { exact: true })).toHaveCount(0);
  expect(await page.evaluate(() => JSON.parse(sessionStorage.getItem('song-thanh:compare-items') || '[]'))).toEqual([]);
});

test('slow comparison refresh keeps the mounted table and its position', async ({
  page,
}) => {
  const f = await fixture(page, refs());
  await page.goto('/san-pham/so-sanh');
  const table = page.getByRole('table');
  await expect(table).toBeVisible();
  const mounted = await table.elementHandle(),
    before = await table.boundingBox();
  let release = () => {},
    started = false;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route('**/public/product-comparison/resolve', async (route) => {
    started = true;
    await gate;
    await route.fallback().catch(() => {});
  });
  try {
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect.poll(() => started).toBe(true);
    expect(await mounted!.evaluate((node) => node.isConnected)).toBe(true);
    await expect(table).toBeVisible();
    await expect(
      table
        .getByRole('button', { name: 'Yêu cầu báo giá', exact: true })
        .first(),
    ).toBeDisabled();
    expect((await table.boundingBox())!.y).toBeCloseTo(before!.y, 0);
  } finally {
    release();
  }
  expect(f.unexpected).toEqual([]);
});

test('typing during a slow product search keeps the picker and its previous results stable', async ({
  page,
}) => {
  const f = await fixture(page);
  await page.goto('/san-pham/so-sanh');
  await page.getByRole('button', { name: 'Thêm model', exact: true }).click();
  const dialog = page.getByRole('dialog', {
      name: 'Chọn model so sánh',
      exact: true,
    }),
    input = dialog.getByRole('textbox', {
      name: 'Tìm tên sản phẩm hoặc mã model',
      exact: true,
    });
  await input.fill('ổ cắm');
  await expect(
    dialog.getByRole('button', { name: codes[0], exact: true }),
  ).toBeEnabled();
  const before = await dialog.boundingBox(),
    model = await dialog
      .getByRole('button', { name: codes[0], exact: true })
      .elementHandle();
  let release = () => {},
    started = false;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route('**/public/product-groups?*', async (route) => {
    started = true;
    await gate;
    await route.fallback().catch(() => {});
  });
  try {
    await input.fill('ổ cắm máy tính');
    await expect.poll(() => started).toBe(true);
    expect(await model!.evaluate((node) => node.isConnected)).toBe(true);
    await expect(
      dialog.getByRole('button', { name: codes[0], exact: true }),
    ).toBeDisabled();
    const during = await dialog.boundingBox();
    expect(during!.height).toBeCloseTo(before!.height, 0);
    expect(during!.y).toBeCloseTo(before!.y, 0);
  } finally {
    release();
  }
  await expect(
    dialog.getByRole('button', { name: codes[0], exact: true }),
  ).toBeEnabled();
  expect(f.errors).toEqual([]);
  expect(f.unexpected).toEqual([]);
});

test('pending model replacement keeps the previous table visible and unavailable for stale actions', async ({
  page,
}) => {
  const f = await fixture(page, refs());
  await page.goto('/san-pham/so-sanh');
  const table = page.getByRole('table');
  await expect(table).toBeVisible();
  const mounted = await table.elementHandle();
  await table
    .getByRole('button', { name: 'Thay model', exact: true })
    .first()
    .click();
  const dialog = page.getByRole('dialog', {
    name: 'Thay model so sánh',
    exact: true,
  });
  await dialog.getByRole('textbox').fill('ổ cắm');
  await expect(
    dialog.getByRole('button', { name: codes[3], exact: true }),
  ).toBeEnabled();
  let release = () => {},
    started = false;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route('**/public/product-comparison/resolve', async (route) => {
    started = true;
    await gate;
    await route.fallback().catch(() => {});
  });
  try {
    await dialog.getByRole('button', { name: codes[3], exact: true }).click();
    await expect.poll(() => started).toBe(true);
    expect(await mounted!.evaluate((node) => node.isConnected)).toBe(true);
    await expect(
      page.locator('[aria-label="Bảng so sánh thông số"]'),
    ).toHaveAttribute('inert', '');
  } finally {
    release();
  }
  await expect(table.getByText(codes[3], { exact: true })).toBeVisible();
  await expect(table.getByText(codes[0], { exact: true })).toHaveCount(0);
  await expect(
    page.locator('[aria-label="Bảng so sánh thông số"]'),
  ).not.toHaveAttribute('inert', '');
  expect(f.errors).toEqual([]);
  expect(f.unexpected).toEqual([]);
});

test('the selection masthead stays the same size between steps', async ({
  page,
}) => {
  await fixture(page);
  await page.goto('/san-pham/ho-tro-lua-chon');
  const heading = page.getByRole('heading', { level: 1 }),
    header = heading.locator('xpath=ancestor::header');
  await expect(
    page.getByRole('button', { name: 'Ổ cắm & công tắc', exact: true }),
  ).toBeVisible();
  const initial = (await header.boundingBox())!.height;
  await page
    .getByRole('button', { name: 'Ổ cắm & công tắc', exact: true })
    .click();
  await expect(
    page.getByLabel('Dòng điện cần dùng', { exact: true }),
  ).toBeVisible();
  expect((await header.boundingBox())!.height).toBeCloseTo(initial, 0);
});
async function findModels(page: Page) {
  await page
    .getByRole('button', { name: 'Tìm model theo nhu cầu', exact: true })
    .click();
  await expect(page.locator('[data-selection-model]')).toHaveCount(3);
}

test('comparison shows exact models, honest missing data, differences and optional sources', async ({
  page,
}) => {
  const f = await fixture(page, refs());
  await page.goto('/san-pham/so-sanh');
  const main = page.getByRole('main'),
    table = main.getByRole('table');
  await expect(
    main.getByRole('heading', {
      name: 'So sánh các model',
      exact: true,
    }),
  ).toBeVisible();
  const ip = table
    .getByRole('row')
    .filter({ has: page.getByRole('rowheader', { name: /Cấp bảo vệ IP/ }) });
  await expect(ip.getByRole('cell').nth(0)).toContainText('IP44');
  await expect(ip.getByRole('cell').nth(1)).toHaveText('—');
  await expect(table.getByText('Xem giá trị gốc', { exact: true })).toHaveCount(
    0,
  );
  await main.getByLabel('Hiện nguồn thông số', { exact: true }).check();
  await expect(table.getByText('Xem giá trị gốc', { exact: true })).toHaveCount(
    5,
  );
  await main.getByLabel('Hiện nguồn thông số', { exact: true }).uncheck();
  await main.getByLabel('Chỉ xem khác biệt', { exact: true }).check();
  await expect(
    table.getByRole('rowheader', { name: 'Điện áp định mức', exact: true }),
  ).toHaveCount(0);
  await expect(ip).toBeVisible();
  await main.getByLabel('Chỉ xem khác biệt', { exact: true }).uncheck();
  const search = main.getByRole('textbox', {
    name: 'Tìm thông số trong bảng',
    exact: true,
  });
  await search.fill('điện áp');
  await expect(
    table.getByRole('rowheader', { name: /Cấp bảo vệ IP/ }),
  ).toHaveCount(0);
  await expect(
    table.getByRole('rowheader', { name: 'Điện áp định mức', exact: true }),
  ).toBeVisible();
  await search.fill('');
  await preview(page, 'comparison-desktop');
  expect(f.errors).toEqual([]);
  expect(f.unexpected).toEqual([]);
});

test('model picker replaces one slot and restores keyboard focus', async ({
  page,
}) => {
  const f = await fixture(page, refs());
  await page.goto('/san-pham/so-sanh');
  await page
    .getByRole('table')
    .getByRole('button', { name: 'Thay model', exact: true })
    .first()
    .click();
  await page
    .getByRole('textbox', { name: 'Chọn sản phẩm thay model đang xem' })
    .fill('ổ cắm');
  await page
    .getByRole('form', { name: 'Tìm model so sánh' })
    .getByRole('button', { name: 'Chọn model của Ổ cắm máy tính', exact: true })
    .click();
  const picker = page.getByRole('dialog', {
    name: 'Chọn biến thể',
    exact: true,
  });
  await expect(picker).toBeVisible();
  await picker.getByRole('button').filter({ hasText: codes[2] }).click();
  await expect(picker).toHaveCount(0);
  await expect
    .poll(async () =>
      JSON.parse(
        (await page.evaluate(() =>
          sessionStorage.getItem('song-thanh:compare-items'),
        )) ?? '[]',
      ).map((ref: { id: string }) => ref.id),
    )
    .toEqual([ids[2], ids[1]]);
  const confirmation = page.getByRole('dialog', { name: 'Đã thay sản phẩm so sánh', exact: true });
  await confirmation.getByRole('button', { name: 'Đóng', exact: true }).click();
  await expect(
    page.getByRole('button', { name: 'Thêm model', exact: true }),
  ).toBeFocused();
  expect(f.unexpected).toEqual([]);
  expect(f.errors).toEqual([]);
});

test('comparison retries safely, keeps exact quote drafts and removes only unpublished models', async ({
  page,
}) => {
  const f = await fixture(page, refs());
  f.setComparisonOffline(true);
  await page.goto('/san-pham/so-sanh');
  await expect(
    page.getByRole('alert', { name: 'Không tải được so sánh' }),
  ).toBeVisible();
  expect(
    JSON.parse(
      (await page.evaluate(() =>
        sessionStorage.getItem('song-thanh:compare-items'),
      )) ?? '[]',
    ),
  ).toEqual(refs());
  f.setComparisonOffline(false);
  await page.getByRole('button', { name: 'Thử tải lại', exact: true }).click();
  await page
    .getByRole('table')
    .getByRole('button', { name: 'Yêu cầu báo giá', exact: true })
    .nth(1)
    .click();
  const quote = page.getByRole('dialog', {
    name: 'Danh sách yêu cầu',
    exact: true,
  });
  await expect(quote).toContainText(codes[1]);
  expect(
    JSON.parse(
      (await page.evaluate(() =>
        sessionStorage.getItem('song-thanh:quote-request-items'),
      )) ?? '[]',
    )[0].product_variant_id,
  ).toBe(ids[1]);
  await quote
    .getByRole('button', { name: 'Đóng danh sách yêu cầu', exact: true })
    .click();
  f.unpublish(ids[0]);
  await page.reload();
  await expect(
    page.getByRole('table').getByText(codes[0], { exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByRole('table').getByText(codes[1], { exact: true }),
  ).toBeVisible();
  expect(
    JSON.parse(
      (await page.evaluate(() =>
        sessionStorage.getItem('song-thanh:compare-items'),
      )) ?? '[]',
    ),
  ).toEqual([{ scope: 'variant', id: ids[1] }]);
  expect(
    JSON.parse(
      (await page.evaluate(() =>
        sessionStorage.getItem('song-thanh:quote-request-items'),
      )) ?? '[]',
    )[0].product_variant_id,
  ).toBe(ids[1]);
  expect(f.unexpected).toEqual([]);
  expect(f.errors).toEqual([]);
});

test('the selection journey reveals needs then compact results with reasons and exact quote context', async ({
  page,
}) => {
  const f = await fixture(page);
  await page.goto('/san-pham/ho-tro-lua-chon');
  const main = page.getByRole('main');
  await expect(
    main.getByRole('button', { name: 'Ổ cắm & công tắc', exact: true }),
  ).toBeVisible();
  await expect(
    main.getByLabel('Dòng điện cần dùng', { exact: true }),
  ).toHaveCount(0);
  expect(
    (
      await new AxeBuilder({ page })
        .include('main')
        .withTags(['wcag2a', 'wcag2aa', 'wcag21aa'])
        .analyze()
    ).violations,
  ).toEqual([]);
  await preview(page, 'selection-start');
  await main
    .getByRole('button', { name: 'Ổ cắm & công tắc', exact: true })
    .click();
  await chooseNeeds(page);
  expect(
    (
      await new AxeBuilder({ page })
        .include('main')
        .withTags(['wcag2a', 'wcag2aa', 'wcag21aa'])
        .analyze()
    ).violations,
  ).toEqual([]);
  await expect(main).not.toContainText('Nhập điều kiện bạn đã biết');
  await expect(main).not.toContainText('Chỉ thông số đã xác minh mới');
  await expect(main).not.toContainText('Giải thích tiêu chí');
  await expect(main).not.toContainText(
    'Xác định dòng điện và điều kiện nơi lắp đặt.',
  );
  await preview(page, 'selection-needs-desktop');
  await findModels(page);
  const pass = page.locator('[data-selection-model="' + ids[0] + '"]'),
    unknown = page.locator('[data-selection-model="' + ids[1] + '"]');
  await expect(
    main.getByLabel('Dòng điện cần dùng', { exact: true }),
  ).toHaveCount(0);
  await expect(page.locator('#selection-stage-title')).toBeFocused();
  await expect(
    pass.getByText('Đạt điều kiện bắt buộc đã kiểm tra', { exact: true }),
  ).toBeVisible();
  await expect(
    unknown.getByText('Cần kiểm tra thêm', { exact: true }),
  ).toBeVisible();
  await expect(
    pass
      .getByText('Thông số đã xác minh đáp ứng yêu cầu.', { exact: true })
      .first(),
  ).toBeVisible();
  const reasons = pass.locator('details').first();
  await expect(reasons).not.toHaveAttribute('open', '');
  await reasons.locator('summary').click();
  await expect(
    reasons.getByText('Thông số đã xác minh đáp ứng yêu cầu.', { exact: true }),
  ).toBeVisible();
  await reasons.locator('summary').click();
  await preview(page, 'selection-results-desktop');
  await pass
    .getByRole('button', { name: 'Trao đổi / báo giá', exact: true })
    .click();
  const draft = JSON.parse(
    (await page.evaluate(() =>
      sessionStorage.getItem('song-thanh:quote-request-items'),
    )) ?? '[]',
  )[0];
  expect(draft.product_variant_id).toBe(ids[0]);
  expect(draft.selection_context.requirements).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        label: 'Dòng điện cần dùng',
        value: 'Tối thiểu 12 A',
      }),
    ]),
  );
  expect(f.unexpected).toEqual([]);
  expect(f.errors).toEqual([]);
});

test('errors and unit changes keep the user in control of entered needs', async ({
  page,
}) => {
  const f = await fixture(page);
  await page.goto('/san-pham/ho-tro-lua-chon?category=' + categoryId);
  const input = page.getByLabel('Dòng điện cần dùng', { exact: true });
  await input.fill('12');
  f.setSelectionOffline(true);
  await page
    .getByRole('button', { name: 'Tìm model theo nhu cầu', exact: true })
    .click();
  await expect(
    page.getByRole('alert', { name: 'Lỗi đối chiếu yêu cầu' }),
  ).toBeVisible();
  await expect(input).toHaveValue('12');
  await page
    .getByLabel('Đơn vị — Dòng điện cần dùng', { exact: true })
    .selectOption('mA');
  await expect(input).toHaveValue('');
  await expect(
    page.getByRole('status').filter({ hasText: 'Đã đổi đơn vị' }),
  ).toBeVisible();
  expect(f.unexpected).toEqual([]);
  expect(f.errors).toEqual([]);
});

test('status filtering and stale guide recovery preserve the exact needs across stages', async ({
  page,
}) => {
  const f = await fixture(page);
  await page.goto('/san-pham/ho-tro-lua-chon?category=' + categoryId);
  await chooseNeeds(page);
  await findModels(page);
  await page.getByRole('button', { name: /Cần kiểm tra thêm/ }).click();
  await expect(page.locator('[data-selection-model]')).toHaveCount(1);
  await expect(page.locator('[data-selection-model]')).toHaveAttribute(
    'data-selection-model',
    ids[1],
  );
  expect(
    f.requests
      .filter((request) => request.path === '/public/product-selection/match')
      .at(-1)?.body.status,
  ).toBe('unknown');
  await page
    .getByRole('button', { name: 'Chỉnh nhu cầu', exact: true })
    .click();
  const input = page.getByLabel('Dòng điện cần dùng', { exact: true }),
    submit = page.getByRole('button', {
      name: 'Tìm model theo nhu cầu',
      exact: true,
    });
  await expect(input).toHaveValue('12');
  f.makeStale();
  await submit.click();
  await expect(
    page.getByRole('alert', { name: 'Lỗi đối chiếu yêu cầu' }),
  ).toContainText('Bộ câu hỏi đã đổi');
  await expect(input).toHaveValue('12');
  await expect(submit).toBeDisabled();
  await page
    .getByRole('button', { name: 'Đọc lại bộ câu hỏi', exact: true })
    .click();
  await expect(input).toHaveValue('12');
  await expect(submit).toBeEnabled();
  await findModels(page);
  expect(f.unexpected).toEqual([]);
  expect(f.errors).toEqual([]);
});

test('a category without a technical guide clearly offers basic lookup', async ({
  page,
}) => {
  const f = await fixture(page);
  await page.route(
    '**/public/product-selection/categories/*/profile',
    (route) =>
      route.fulfill({
        json: {
          ok: true,
          data: {
            category_id: categoryId,
            revision_id: null,
            profile_token: 'basic',
            version: 0,
            inherited: false,
            profile: {
              schema_version: 1,
              mode: 'basic',
              title: 'Tra cứu ổ cắm',
              description: '',
              questions: [],
            },
          },
        },
      }),
  );
  await page.goto('/san-pham/ho-tro-lua-chon?category=' + categoryId);
  await expect(page.locator('#selection-stage-title')).toContainText(
    'Ổ cắm & công tắc',
  );
  await expect(page.getByRole('main')).not.toContainText(
    'Chưa có hướng dẫn kỹ thuật',
  );
  await expect(
    page.getByRole('button', { name: 'Tra cứu sản phẩm', exact: true }),
  ).toBeEnabled();
  await expect(
    page.getByText('Đạt điều kiện đã kiểm tra', { exact: true }),
  ).toHaveCount(0);
  await page
    .getByRole('button', { name: 'Tra cứu sản phẩm', exact: true })
    .click();
  await expect(page.locator('[data-selection-model]')).toHaveCount(3);
  await expect(page.getByLabel('Lọc trạng thái kết quả')).toHaveCount(0);
  await expect(page.getByText('Nhu cầu đã nhập', { exact: true })).toHaveCount(
    0,
  );
  await expect(
    page.getByText('Vì sao có kết quả này?', { exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByText('Đạt điều kiện đã kiểm tra', { exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByText('Xem thông số nguồn (2)', { exact: true }),
  ).toHaveCount(3);
  expect(f.unexpected).toEqual([]);
  expect(f.errors).toEqual([]);
});

test('responsive comparison shows values side by side and needs editing works without a modal', async ({
  page,
}) => {
  const f = await fixture(page, refs(3));
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/san-pham/so-sanh');
  const table = page.getByRole('table');
  await expect(table).toBeVisible();
  for (const width of [320, 390, 600, 768, 1024, 1440, 2560]) {
    await page.setViewportSize({ width, height: 900 });
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(width);
    const cells = table
      .getByRole('row')
      .filter({ has: page.getByRole('rowheader', { name: /Dòng định mức/ }) })
      .getByRole('cell');
    const boxes = await Promise.all(
      [0, 1, 2].map((index) => cells.nth(index).boundingBox()),
    );
    for (const box of boxes) {
      expect(box!.x).toBeGreaterThanOrEqual(0);
      expect(box!.x + box!.width).toBeLessThanOrEqual(width);
    }
    expect(boxes[0]!.y).toBeCloseTo(boxes[2]!.y, 0);
    expect(boxes[0]!.x).toBeLessThan(boxes[1]!.x);
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await preview(page, 'comparison-mobile');
  await table
    .getByRole('rowheader', { name: /Dòng định mức/ })
    .scrollIntoViewIfNeeded();
  await page.screenshot({
    path: path.join(artifacts, 'comparison-mobile-table.png'),
  });
  expect(
    (
      await new AxeBuilder({ page })
        .include('main')
        .withTags(['wcag2a', 'wcag2aa', 'wcag21aa'])
        .analyze()
    ).violations,
  ).toEqual([]);
  await page.goto('/san-pham/ho-tro-lua-chon?category=' + categoryId);
  await chooseNeeds(page);
  await preview(page, 'selection-needs-mobile');
  await findModels(page);
  await preview(page, 'selection-results-mobile');
  await page
    .getByRole('button', { name: 'Chỉnh nhu cầu', exact: true })
    .click();
  await expect(
    page.getByLabel('Dòng điện cần dùng', { exact: true }),
  ).toHaveValue('12');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.locator('[data-comparison-container]')).toHaveCSS(
    'padding-bottom',
    '0px',
  );
  await expect(
    page.getByRole('region', { name: 'Danh sách so sánh', exact: true }),
  ).toHaveCount(0);
  await findModels(page);
  for (const width of [320, 390, 768, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(width);
  }
  await page.setViewportSize({ width: 390, height: 844 });
  expect(
    (
      await new AxeBuilder({ page })
        .include('main')
        .withTags(['wcag2a', 'wcag2aa', 'wcag21aa'])
        .analyze()
    ).violations,
  ).toEqual([]);
  expect(f.errors).toEqual([]);
  expect(f.unexpected).toEqual([]);
});

test('direct model chips select several models without moving the comparison table', async ({
  page,
}) => {
  const f = await fixture(page);
  await page.goto('/san-pham/so-sanh');
  await page.getByRole('button', { name: 'Thêm model', exact: true }).click();
  const dialog = page.getByRole('dialog', {
      name: 'Chọn model so sánh',
      exact: true,
    }),
    form = dialog.getByRole('form', { name: 'Tìm model so sánh' });
  await form
    .getByRole('textbox', {
      name: 'Tìm tên sản phẩm hoặc mã model',
      exact: true,
    })
    .fill('ổ cắm');
  await form.getByRole('button', { name: codes[0], exact: true }).click();
  await form.getByRole('button', { name: codes[1], exact: true }).click();
  await expect(dialog).toBeVisible();
  await form.getByRole('button', { name: codes[2], exact: true }).click();
  await expect(
    form.getByRole('button', { name: codes[3], exact: true }),
  ).toBeDisabled();
  await form.getByRole('button', { name: codes[0], exact: true }).click();
  await form.getByRole('button', { name: codes[0], exact: true }).click();
  await dialog
    .getByRole('button', { name: 'Đóng tìm kiếm', exact: true })
    .click();
  await expect(dialog).not.toBeVisible();
  await expect(
    page.getByRole('region', { name: 'Bảng so sánh thông số', exact: true }),
  ).toBeFocused();
  const headerWidth = await page
    .locator('header.site-header-surface')
    .evaluate((node) => node.getBoundingClientRect().width);
  const table = page.getByRole('table'),
    tableTop = await table.evaluate(
      (node) => node.getBoundingClientRect().top + scrollY,
    );
  await table
    .getByRole('button', { name: 'Thay model', exact: true })
    .first()
    .click();
  expect(
    await page
      .locator('header.site-header-surface')
      .evaluate((node) => node.getBoundingClientRect().width),
  ).toBeCloseTo(headerWidth, 0);
  expect(
    await page
      .locator('table')
      .evaluate((node) => node.getBoundingClientRect().top + scrollY),
  ).toBeCloseTo(tableTop, 0);
  const replace = page.getByRole('dialog', {
    name: 'Thay model so sánh',
    exact: true,
  });
  await replace.getByRole('button', { name: codes[3], exact: true }).click();
  await expect
    .poll(async () =>
      JSON.parse(
        (await page.evaluate(() =>
          sessionStorage.getItem('song-thanh:compare-items'),
        )) ?? '[]',
      ).map((ref: { id: string }) => ref.id),
    )
    .toEqual([ids[3], ids[2], ids[0]]);
  await expect(replace).not.toBeVisible();
  await page.getByRole('dialog', { name: 'Đã thay sản phẩm so sánh', exact: true }).getByRole('button', { name: 'Đóng', exact: true }).click();
  await expect(
    page.getByRole('region', { name: 'Bảng so sánh thông số', exact: true }),
  ).toBeFocused();
  await expect(page.getByRole('main')).not.toContainText(
    'INTERNAL-NOT-EXPOSED',
  );
  expect(f.errors).toEqual([]);
  expect(f.unexpected).toEqual([]);
});

test('category search accepts Vietnamese without accents and going back preserves needs', async ({
  page,
}) => {
  const f = await fixture(page);
  await page.goto('/san-pham/ho-tro-lua-chon');
  await page
    .getByRole('textbox', { name: 'Tìm loại thiết bị', exact: true })
    .fill('  O   CAM  ');
  await expect(
    page.getByRole('button', { name: 'Ổ cắm & công tắc', exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Bộ nguồn', exact: true }),
  ).toHaveCount(0);
  await page
    .getByRole('button', { name: 'Ổ cắm & công tắc', exact: true })
    .click();
  await chooseNeeds(page);
  await page.getByRole('radio', { name: 'Ngoài trời', exact: true }).check();
  await page
    .getByRole('navigation', { name: 'Các bước chọn thiết bị', exact: true })
    .getByRole('button', { name: /Loại thiết bị/ })
    .click();
  await page
    .getByRole('button', { name: 'Ổ cắm & công tắc', exact: true })
    .click();
  await expect(
    page.getByLabel('Dòng điện cần dùng', { exact: true }),
  ).toHaveValue('12');
  await expect(
    page.getByRole('radio', { name: 'Ngoài trời', exact: true }),
  ).toBeChecked();
  await findModels(page);
  const tray = page.getByRole('region', {
    name: 'Danh sách so sánh',
    exact: true,
  });
  await page
    .locator('[data-selection-model="' + ids[0] + '"]')
    .getByRole('button', { name: 'So sánh ' + codes[0], exact: true })
    .click();
  await expect(tray.getByText(codes[0], { exact: true })).toBeVisible();
  expect(f.errors).toEqual([]);
  expect(f.unexpected).toEqual([]);
});

test('leaving a pending search cancels the response and retains needs when returning', async ({
  page,
}) => {
  const f = await fixture(page);
  await page.goto('/san-pham/ho-tro-lua-chon?category=' + categoryId);
  await chooseNeeds(page);
  let release = () => {},
    started = false;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route('**/public/product-selection/match', async (route) => {
    started = true;
    await gate;
    await route.fallback().catch(() => {});
  });
  const cancelled = page.waitForEvent('requestfailed', {
    predicate: (request) =>
      request.url().endsWith('/public/product-selection/match'),
  });
  try {
    await page
      .getByRole('button', { name: 'Tìm model theo nhu cầu', exact: true })
      .click();
    await expect.poll(() => started).toBe(true);
    await page
      .getByRole('navigation', { name: 'Các bước chọn thiết bị', exact: true })
      .getByRole('button', { name: /Loại thiết bị/ })
      .click();
    release();
    await cancelled;
    await expect(
      page.getByRole('button', { name: 'Ổ cắm & công tắc', exact: true }),
    ).toBeVisible();
    await page
      .getByRole('button', { name: 'Ổ cắm & công tắc', exact: true })
      .click();
    await expect(
      page.getByLabel('Dòng điện cần dùng', { exact: true }),
    ).toHaveValue('12');
    await expect(page.locator('[data-selection-model]')).toHaveCount(0);
    expect(f.errors).toEqual([]);
    expect(f.unexpected).toEqual([]);
  } finally {
    release();
  }
});

test('category hierarchy keeps parent guides reachable and focuses the selected group', async ({
  page,
}) => {
  const f = await fixture(page),
    childId = 'a2000000-0000-4000-8000-000000000004';
  await page.route('**/public/product-categories', (route) =>
    route.fulfill({
      json: {
        ok: true,
        data: {
          items: [
            { id: categoryId, name: 'Thiết bị điện', parent_id: null },
            { id: childId, name: 'Ổ cắm ngoài trời', parent_id: categoryId },
          ],
        },
      },
    }),
  );
  await page.goto('/san-pham/ho-tro-lua-chon');
  await expect(
    page.getByRole('button', { name: 'Thiết bị điện', exact: true }),
  ).toBeVisible();
  await page
    .getByRole('button', {
      name: 'Xem 1 nhóm thiết bị trong Thiết bị điện',
      exact: true,
    })
    .click();
  await expect(
    page.getByRole('heading', { name: 'Thiết bị điện', exact: true }),
  ).toBeFocused();
  await page
    .getByRole('button', { name: 'Ổ cắm ngoài trời', exact: true })
    .click();
  await expect(
    page.getByLabel('Dòng điện cần dùng', { exact: true }),
  ).toBeVisible();
  expect(
    f.requests.filter((request) => request.path.endsWith('/profile')).at(-1)
      ?.path,
  ).toContain(childId);
  expect(f.errors).toEqual([]);
  expect(f.unexpected).toEqual([]);
});

test('slow selection filtering preserves results, controls and scroll position', async ({
  page,
}) => {
  const f = await fixture(page);
  await page.goto('/san-pham/ho-tro-lua-chon?category=' + categoryId);
  await chooseNeeds(page);
  await findModels(page);
  const filter = page.getByRole('button', { name: /Cần kiểm tra thêm/ });
  await filter.scrollIntoViewIfNeeded();
  const mounted = await page
      .locator('[data-selection-model]')
      .first()
      .elementHandle(),
    before = await filter.boundingBox(),
    scrollBefore = await page.evaluate(() => scrollY);
  let release = () => {},
    started = false;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route('**/public/product-selection/match', async (route) => {
    started = true;
    await gate;
    await route.fallback().catch(() => {});
  });
  try {
    await filter.click();
    await expect.poll(() => started).toBe(true);
    expect(await mounted!.evaluate((node) => node.isConnected)).toBe(true);
    await expect(page.locator('[data-selection-model]')).toHaveCount(3);
    await expect(filter).toBeDisabled();
    expect((await filter.boundingBox())!.y).toBeCloseTo(before!.y, 0);
    expect(await page.evaluate(() => scrollY)).toBeCloseTo(scrollBefore, 0);
  } finally {
    release();
  }
  await expect(page.locator('[data-selection-model]')).toHaveCount(1);
  await expect(filter).toBeEnabled();
  expect(f.errors).toEqual([]);
  expect(f.unexpected).toEqual([]);
});

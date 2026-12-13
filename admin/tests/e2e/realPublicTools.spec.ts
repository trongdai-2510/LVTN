import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

declare global {
  interface Window {
    productToolsQA: {
      max_event_duration_ms: number;
      long_tasks: number;
      layout_shift_sum: number;
      supported_entry_types: string[];
      shifts: {
        value: number;
        at_ms: number;
        route: string;
        sources: string[];
      }[];
    };
  }
}

// Opt-in, read-only checks against the existing published catalogue. Product API responses are never mocked.
const api = process.env.REAL_PRODUCT_API_BASE_URL ?? 'http://localhost:4000';
const artifacts = path.resolve(
  __dirname,
  '../../tmp/qa-artifacts/real-public-tools-previews',
);
type Model = { id: string; model_code: string; variant_name: string };
type ResolvedComparison = {
  rows: { label: string; different: boolean; cells: { text: string }[] }[];
  unavailable: unknown[];
};
let sample: {
  category_id: string;
  category_name: string;
  slug: string;
  name: string;
  variants: Model[];
};
test.beforeAll(async ({ request }) => {
  for (const url of [
    api,
    process.env.REAL_PUBLIC_TOOLS_BASE_URL ?? 'http://localhost:3100',
  ])
    if (!['localhost', '127.0.0.1'].includes(new URL(url).hostname))
      throw Error(
        'This check targets the local real database API and frontend.',
      );
  await mkdir(artifacts, { recursive: true });
  const categories = (
    await (await request.get(api + '/public/product-categories')).json()
  ).data.items;
  const groups = (
    await (
      await request.get(
        api + '/public/product-groups?page_size=20&include_facets=false',
      )
    ).json()
  ).data.items;
  for (const group of groups.filter(
    (row: { variant_count: number }) =>
      row.variant_count >= 3 && row.variant_count <= 12,
  )) {
    const detail = (
      await (
        await request.get(api + '/public/product-groups/' + group.slug)
      ).json()
    ).data;
    const variants = detail.variants.filter((row: Model) => row.model_code);
    if (variants.length >= 3) {
      sample = {
        category_id: group.category_id,
        category_name: categories.find(
          (row: { id: string }) => row.id === group.category_id,
        ).name,
        slug: group.slug,
        name: group.name,
        variants: variants.map(({ id, model_code, variant_name }: Model) => ({
          id,
          model_code,
          variant_name,
        })),
      };
      break;
    }
  }
  expect(
    sample,
    'A published product with three real public models is required',
  ).toBeTruthy();
});

async function guardAndMeasure(page: Page) {
  await page.addInitScript(() => {
    window.productToolsQA = {
      max_event_duration_ms: 0,
      long_tasks: 0,
      layout_shift_sum: 0,
      supported_entry_types: [...PerformanceObserver.supportedEntryTypes],
      shifts: [],
    };
    for (const type of ['event', 'longtask', 'layout-shift']) {
      if (!PerformanceObserver.supportedEntryTypes.includes(type)) continue;
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          if (entry.entryType === 'event')
            window.productToolsQA.max_event_duration_ms = Math.max(
              window.productToolsQA.max_event_duration_ms,
              entry.duration,
            );
          if (entry.entryType === 'longtask')
            window.productToolsQA.long_tasks++;
          const shift = entry as PerformanceEntry & {
            hadRecentInput: boolean;
            value: number;
            sources: { node: Element | null }[];
          };
          if (entry.entryType === 'layout-shift' && !shift.hadRecentInput) {
            window.productToolsQA.layout_shift_sum += shift.value;
            window.productToolsQA.shifts.push({
              value: shift.value,
              at_ms: Math.round(entry.startTime),
              route: location.pathname,
              sources: shift.sources.map(
                (source) => source.node?.tagName + '.' + source.node?.className,
              ),
            });
          }
        }
      }).observe({
        type,
        buffered: true,
        durationThreshold: 16,
      } as PerformanceObserverInit);
    }
  });
  const errors: string[] = [],
    blocked: string[] = [],
    external: string[] = [],
    network: { path: string; status: number; ms: number | null }[] = [];
  const pending = new WeakMap<object, (typeof network)[number]>();
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (
      message.type() === 'error' &&
      !/Failed to load resource/.test(message.text())
    )
      errors.push(message.text());
  });
  page.on('response', (response) => {
    const request = response.request(),
      pathname = new URL(response.url()).pathname;
    if (
      response.status() >= 400 &&
      request.method() === 'GET' &&
      (pathname.startsWith('/public/') || pathname === '/_next/image')
    )
      errors.push('HTTP ' + response.status() + ' ' + pathname);
    if (pathname.includes('/public/product-')) {
      const entry = {
        path: pathname,
        status: response.status(),
        ms: null as number | null,
      };
      network.push(entry);
      pending.set(request, entry);
    }
  });
  page.on('requestfinished', (request) => {
    const entry = pending.get(request),
      timing = request.timing();
    if (entry)
      entry.ms =
        timing.responseEnd >= 0 ? Math.round(timing.responseEnd) : null;
  });
  await page.route('**/*', async (route) => {
    const request = route.request(),
      url = new URL(request.url());
    if (!['http:', 'https:'].includes(url.protocol)) return route.continue();
    if (!['localhost', '127.0.0.1'].includes(url.hostname)) {
      external.push(url.hostname);
      return route.abort();
    }
    if (
      !['GET', 'HEAD', 'OPTIONS'].includes(request.method()) &&
      ![
        '/public/product-selection/match',
        '/public/product-comparison/resolve',
      ].includes(url.pathname)
    ) {
      blocked.push(request.method() + ' ' + url.pathname);
      return route.abort();
    }
    return route.continue();
  });
  return { errors, blocked, external, network };
}
async function actualMatch(page: Page, button: string) {
  const waiting = page.waitForResponse(
    (response) =>
      response.url().endsWith('/public/product-selection/match') &&
      response.request().method() === 'POST',
  );
  const start = Date.now();
  await page.getByRole('button', { name: button, exact: true }).click();
  const response = await waiting;
  expect(response.ok(), await response.text()).toBeTruthy();
  const result = (await response.json()).data;
  await expect(page.locator('[data-selection-model]')).toHaveCount(
    result.items.length,
  );
  return { result, ms: Date.now() - start };
}
async function publicImageLoaded(page: Page) {
  const image = page.locator('[data-selection-model] img').first();
  if (await image.count())
    await expect
      .poll(() =>
        image.evaluate((node) => (node as HTMLImageElement).naturalWidth),
      )
      .toBeGreaterThan(0);
}
async function compareChosen(page: Page, ids: Model[]) {
  const response = page.waitForResponse(
    (row) =>
      row.url().endsWith('/public/product-comparison/resolve') &&
      row.request().postDataJSON().items.length === ids.length,
  );
  for (const model of ids)
    await page
      .locator('[data-selection-model="' + model.id + '"]')
      .getByRole('button', { name: 'So sánh ' + model.model_code, exact: true })
      .click();
  await page.getByRole('link', { name: 'So sánh ngay', exact: true }).click();
  const result = await response;
  expect(result.ok()).toBeTruthy();
  await expect(page.getByRole('table')).toBeVisible();
  for (const model of ids)
    await expect(
      page.getByRole('table').getByText(model.model_code, { exact: true }),
    ).toBeVisible();
  const resolved: ResolvedComparison = (await result.json()).data;
  await expectComparisonRows(page, resolved);
  return resolved;
}
async function expectComparisonRows(page: Page, resolved: ResolvedComparison) {
  for (const row of resolved.rows) {
    const rendered = page
      .getByRole('table')
      .locator('tbody tr')
      .filter({
        has: page.getByRole('rowheader', {
          name: row.label + (row.different ? ' Khác nhau' : ''),
          exact: true,
        }),
      });
    for (const [index, cell] of row.cells.entries())
      await expect(
        rendered.locator('td').nth(index).locator(':scope > span').first(),
      ).toHaveText(cell.text || '—');
  }
}
async function expectContactDoesNotBlockContent(page: Page) {
  const trigger = page.locator('[data-floating-contact-trigger]');
  if (await trigger.isVisible())
    expect(
      await trigger.evaluate((button) => {
        const box = button.getBoundingClientRect();
        return button.parentElement!.contains(
          document.elementFromPoint(box.left - 24, box.top + box.height / 2),
        );
      }),
      'The closed contact menu must not intercept clicks beside its button',
    ).toBe(false);
  if (await trigger.isVisible()) {
    await trigger.click();
    await expect(page.locator('[data-floating-contact-panel]')).toBeVisible();
    await trigger.click();
    await expect(page.locator('[data-floating-contact-panel]')).toBeHidden();
  }
}

test('the real contact launcher remains usable outside the focused tools', async ({
  page,
}, testInfo) => {
  test.skip(
    testInfo.project.name !== 'laptop',
    'Check the shared launcher once outside the tools.',
  );
  const capture = await guardAndMeasure(page);
  await page.goto('/');
  await expect(page.locator('[data-floating-contact-trigger]')).toBeVisible();
  await expectContactDoesNotBlockContent(page);
  expect(capture.errors).toEqual([]);
  expect(
    capture.blocked.filter((row) => !row.endsWith('/public/site-views')),
  ).toEqual([]);
});

test('real catalogue: select, compare, replace, remove, restore and prepare exact quote', async ({
  page,
}, testInfo) => {
  const capture = await guardAndMeasure(page),
    timings: Record<string, number> = {};
  await page.goto('/san-pham/ho-tro-lua-chon');
  await page
    .getByRole('textbox', { name: 'Tìm loại thiết bị', exact: true })
    .fill(sample.category_name);
  await page
    .getByRole('button', { name: sample.category_name, exact: true })
    .click();
  const search = page.getByRole('textbox', {
    name: 'Tên hoặc mã thiết bị (nếu đã biết)',
    exact: true,
  });
  await search.fill(sample.name);
  const selection = await actualMatch(page, 'Tra cứu sản phẩm');
  timings.selection_click_to_results_ms = selection.ms;
  expect(selection.result.mode).toBe('basic');
  await expect(page.getByLabel('Lọc trạng thái kết quả')).toHaveCount(0);
  await expect(page.getByText('Nhu cầu đã nhập', { exact: true })).toHaveCount(
    0,
  );
  await expect(
    page.getByText('Vì sao có kết quả này?', { exact: true }),
  ).toHaveCount(0);
  for (const model of sample.variants) {
    await expect(
      page.locator('[data-selection-model="' + model.id + '"]'),
    ).toBeVisible();
    await expect(
      page.locator('[data-selection-model="' + model.id + '"]'),
    ).toContainText(model.variant_name);
  }
  await publicImageLoaded(page);
  await expect(page.locator('[data-floating-contact-trigger]')).toHaveCount(0);
  await page.screenshot({
    path: path.join(
      artifacts,
      'real-selection-' + testInfo.project.name + '.png',
    ),
    fullPage: true,
  });
  const resolved = await compareChosen(page, sample.variants.slice(0, 2)),
    table = page.getByRole('table');
  expect(resolved.unavailable).toEqual([]);
  const tableTop = await table.evaluate(
    (node) => node.getBoundingClientRect().top + scrollY,
  );
  await page.getByRole('button', { name: 'Thêm model', exact: true }).click();
  const searchPanel = page.getByRole('dialog', {
    name: 'Chọn model so sánh',
    exact: true,
  });
  await searchPanel
    .getByRole('textbox', {
      name: 'Tìm tên sản phẩm hoặc mã model',
      exact: true,
    })
    .fill(sample.name);
  await searchPanel
    .getByRole('button', { name: 'Chọn model của ' + sample.name, exact: true })
    .click();
  const picker = page.getByRole('dialog', {
    name: 'Chọn model để so sánh',
    exact: true,
  });
  await picker
    .getByRole('button')
    .filter({ hasText: sample.variants[2].model_code })
    .click();
  await searchPanel
    .getByRole('button', { name: 'Đóng tìm kiếm', exact: true })
    .click();
  await expect(
    table.getByText(sample.variants[2].model_code, { exact: true }),
  ).toBeVisible();
  expect(
    await table.evaluate((node) => node.getBoundingClientRect().top + scrollY),
  ).toBeCloseTo(tableTop, 0);
  const allRows = table.locator('tbody th[scope="row"]'),
    before = await allRows.count();
  expect(before).toBeGreaterThan(0);
  await page.getByLabel('Chỉ xem khác biệt', { exact: true }).check();
  expect(await allRows.count()).toBeLessThanOrEqual(before);
  await page.getByLabel('Chỉ xem khác biệt', { exact: true }).uncheck();
  await page.getByLabel('Hiện nguồn thông số', { exact: true }).check();
  await expect(
    table.getByText('Xem giá trị gốc', { exact: true }).first(),
  ).toBeVisible();
  await page.getByLabel('Hiện nguồn thông số', { exact: true }).uncheck();
  await page.screenshot({
    path: path.join(
      artifacts,
      'real-comparison-' + testInfo.project.name + '.png',
    ),
    fullPage: true,
  });
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(page.viewportSize()!.width);
  for (const button of await table.getByRole('button').all())
    expect(
      (await button.boundingBox())!.width,
      (await button.getAttribute('aria-label')) ?? 'Three-model button width',
    ).toBeGreaterThanOrEqual(44);
  await table
    .getByRole('button', { name: 'Thay model', exact: true })
    .last()
    .click({ trial: true });
  await page.mouse.wheel(0, 900);
  await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(300);
  await expect
    .poll(() =>
      table
        .locator('thead')
        .evaluate((header) =>
          Math.abs(
            header.getBoundingClientRect().top -
              parseFloat(getComputedStyle(header).top),
          ),
        ),
    )
    .toBeLessThanOrEqual(1);
  await table
    .getByRole('button', { name: 'Yêu cầu báo giá', exact: true })
    .nth(2)
    .click();
  const quote = page.getByRole('dialog', {
    name: 'Danh sách yêu cầu',
    exact: true,
  });
  await expect(quote).toContainText(sample.variants[2].model_code);
  expect(
    JSON.parse(
      (await page.evaluate(() =>
        sessionStorage.getItem('song-thanh:quote-request-items'),
      )) ?? '[]',
    ).at(-1).product_variant_id,
  ).toBe(sample.variants[2].id);
  await quote
    .getByRole('button', { name: 'Đóng danh sách yêu cầu', exact: true })
    .click();
  await table
    .getByRole('button', {
      name: 'Xóa ' + sample.variants[0].model_code + ' khỏi so sánh',
      exact: true,
    })
    .click();
  await expect(
    table.getByText(sample.variants[0].model_code, { exact: true }),
  ).toHaveCount(0);
  await table
    .getByRole('button', { name: 'Thay model', exact: true })
    .first()
    .click();
  const replacePanel = page.getByRole('dialog', {
    name: 'Thay model so sánh',
    exact: true,
  });
  await replacePanel.getByRole('textbox').fill(sample.name);
  await replacePanel
    .getByRole('button', { name: 'Chọn model của ' + sample.name, exact: true })
    .click();
  await page
    .getByRole('dialog', { name: 'Chọn model để so sánh', exact: true })
    .getByRole('button')
    .filter({ hasText: sample.variants[0].model_code })
    .click();
  await expect(
    table.getByText(sample.variants[0].model_code, { exact: true }),
  ).toBeVisible();
  await expect(
    table.getByText(sample.variants[1].model_code, { exact: true }),
  ).toHaveCount(0);
  const journeyPerformance = await page.evaluate(() => window.productToolsQA);
  const restored = page.waitForResponse((response) =>
    response.url().endsWith('/public/product-comparison/resolve'),
  );
  await page.reload();
  const restoredResponse = await restored;
  expect(restoredResponse.ok()).toBeTruthy();
  await expect(
    table.getByText(sample.variants[0].model_code, { exact: true }),
  ).toBeVisible();
  await expect(
    table.getByText(sample.variants[2].model_code, { exact: true }),
  ).toBeVisible();
  await expectComparisonRows(page, (await restoredResponse.json()).data);
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(page.viewportSize()!.width);
  for (const button of await table.getByRole('button').all()) {
    const box = await button.boundingBox();
    expect(
      box!.width,
      (await button.getAttribute('aria-label')) ?? 'Button width',
    ).toBeGreaterThanOrEqual(44);
    expect(box!.height).toBeGreaterThanOrEqual(44);
  }
  expect(
    (
      await new AxeBuilder({ page })
        .include('main')
        .withTags(['wcag2a', 'wcag2aa', 'wcag21aa'])
        .analyze()
    ).violations,
  ).toEqual([]);
  expect(capture.errors).toEqual([]);
  expect(capture.network.filter((row) => row.status >= 400)).toEqual([]);
  expect(
    capture.blocked.filter((row) => !row.endsWith('/public/site-views')),
  ).toEqual([]);
  await writeFile(
    path.join(artifacts, testInfo.project.name + '.json'),
    JSON.stringify(
      {
        sample,
        timings,
        rows: before,
        performance: journeyPerformance,
        restoredPerformance: await page.evaluate(() => window.productToolsQA),
        ...capture,
      },
      null,
      2,
    ),
  );
});

test('real mobile catalogue: pagination, image loading, comparison under slower network and CPU', async ({
  page,
  context,
}, testInfo) => {
  test.skip(
    testInfo.project.name !== 'phone',
    'Run the throttled path once; the full journey runs on every viewport.',
  );
  await page.setViewportSize({ width: 390, height: 844 });
  const capture = await guardAndMeasure(page),
    timings: Record<string, number> = {};
  const cdp = await context.newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  await cdp.send('Network.enable');
  await cdp.send('Network.emulateNetworkConditions', {
    offline: false,
    latency: 150,
    downloadThroughput: (1.5 * 1024 * 1024) / 8,
    uploadThroughput: (750 * 1024) / 8,
  });
  await page.goto('/san-pham/ho-tro-lua-chon?category=' + sample.category_id);
  const first = await actualMatch(page, 'Tra cứu sản phẩm');
  timings.category_click_to_results_ms = first.ms;
  expect(first.result.pagination.total).toBeGreaterThan(
    first.result.items.length,
  );
  await publicImageLoaded(page);
  const nextWaiting = page.waitForResponse((response) =>
    response.url().endsWith('/public/product-selection/match'),
  );
  await page.getByRole('button', { name: 'Trang sau', exact: true }).click();
  const next = await nextWaiting;
  expect(next.ok()).toBeTruthy();
  expect((await next.json()).data.pagination.page).toBe(2);
  await page
    .getByRole('button', { name: 'Chỉnh nhu cầu', exact: true })
    .click();
  await page
    .getByRole('textbox', {
      name: 'Tên hoặc mã thiết bị (nếu đã biết)',
      exact: true,
    })
    .fill(sample.name);
  const filtered = await actualMatch(page, 'Tra cứu sản phẩm');
  timings.filtered_click_to_results_ms = filtered.ms;
  for (const width of [320, 390, 768]) {
    await page.setViewportSize({ width, height: 844 });
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(width);
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({
    path: path.join(artifacts, 'real-selection-mobile.png'),
  });
  const resolved = await compareChosen(page, sample.variants.slice(0, 2));
  const table = page.getByRole('table'),
    mounted = await table.elementHandle(),
    before = await table.boundingBox();
  const refresh = page.waitForResponse((response) =>
    response.url().endsWith('/public/product-comparison/resolve'),
  );
  const start = Date.now();
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await refresh;
  timings.comparison_refresh_ms = Date.now() - start;
  expect(await mounted!.evaluate((node) => node.isConnected)).toBe(true);
  expect((await table.boundingBox())!.y).toBeCloseTo(before!.y, 0);
  expect(
    await page.evaluate(() => window.productToolsQA.layout_shift_sum),
    'Unexpected layout shifts during the throttled real-data flow',
  ).toBeLessThan(0.1);
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 844 });
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(width);
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({
    path: path.join(artifacts, 'real-comparison-mobile.png'),
    fullPage: true,
  });
  expect(
    (
      await new AxeBuilder({ page })
        .include('main')
        .withTags(['wcag2a', 'wcag2aa', 'wcag21aa'])
        .analyze()
    ).violations,
  ).toEqual([]);
  expect(capture.errors).toEqual([]);
  expect(capture.network.filter((row) => row.status >= 400)).toEqual([]);
  expect(
    capture.blocked.filter((row) => !row.endsWith('/public/site-views')),
  ).toEqual([]);
  await writeFile(
    path.join(artifacts, 'mobile.json'),
    JSON.stringify(
      {
        sample,
        timings,
        rows: resolved.rows.length,
        networkProfile: {
          latency_ms: 150,
          download_mbps: 1.5,
          cpu_slowdown: 4,
        },
        ...capture,
        performance: await page.evaluate(() => window.productToolsQA),
      },
      null,
      2,
    ),
  );
});

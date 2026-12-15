import assert from 'node:assert/strict';
import test from 'node:test';
import { readdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { WEBSITE_PAGES, WEBSITE_PAGE_FAMILIES, WEBSITE_MANAGEMENT_SOURCES, websitePagePath } from '../../shared/websitePages.cjs';

test('every public fixed route is discoverable in the shared website page catalog', async () => {
  const root = fileURLToPath(new URL('../src/app/', import.meta.url));
  const pages = await readdir(root, { recursive: true });
  const routes = pages.filter(file => /(^|[\\/])page\.tsx$/.test(file))
    .map(file => '/' + path.dirname(file).split(path.sep).filter(part => part !== '.').join('/'))
    .filter(route => !route.startsWith('/admin-preview'));
  for (const route of routes) assert.ok([...WEBSITE_PAGES.map(page => page.path), ...WEBSITE_PAGE_FAMILIES.map(page => page.pattern)].includes(route), `Register source ownership for public route ${route}`);
  for (const page of [...WEBSITE_PAGES, ...WEBSITE_PAGE_FAMILIES]) {
    assert.ok(page.sources.length > 0);
    for (const source of page.sources) assert.ok(WEBSITE_MANAGEMENT_SOURCES[source]?.permission && WEBSITE_MANAGEMENT_SOURCES[source]?.href);
  }
  assert.equal(new Set(WEBSITE_PAGES.map(page => page.path)).size, WEBSITE_PAGES.length);
});

test('managed tool content resolves to the functional page instead of a second root page', () => {
  assert.equal(websitePagePath('so-sanh-san-pham'), '/san-pham/so-sanh');
  assert.equal(websitePagePath('ho-tro-lua-chon'), '/san-pham/ho-tro-lua-chon');
  assert.equal(websitePagePath('trang-moi-do-khach-tao'), '/trang-moi-do-khach-tao');
});

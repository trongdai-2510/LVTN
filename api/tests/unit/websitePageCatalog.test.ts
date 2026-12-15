import 'reflect-metadata';
import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { WebsitePageCatalogService, WebsitePageCatalogQuery } from '../../src/modules/public/websitePageCatalog.service';
import { PublicRepository } from '../../src/modules/public/public.repository';
import { KnexService } from '../../src/db/knex.service';
import { requiresManagedBodyForPublication } from '../../src/modules/page-content/page-content.guardrails';

test('reopening the product catalog reflects newly published products, renames and removals without a stored list', async () => {
  let items = [{ name: 'Thiết bị A', slug: 'thiet-bi-a' }];
  const repository = { listPublicProductGroups: async (query: { page: number; page_size: number; q: string | null }) => {
    const filtered = items.filter(item => !query.q || item.name.includes(query.q));
    return { items: filtered.slice((query.page - 1) * query.page_size, query.page * query.page_size), pagination: { total: filtered.length } };
  } } as unknown as PublicRepository;
  const catalog = new WebsitePageCatalogService({} as KnexService, repository);
  assert.equal((await catalog.list({ type: 'product' })).items[0].title, 'Thiết bị A');
  items = [{ name: 'Sản phẩm mới', slug: 'san-pham-moi' }, { name: 'Thiết bị đã đổi tên', slug: 'thiet-bi-a' }];
  const second = await catalog.list({ type: 'product', page_size: 1, page: 2 });
  assert.equal(second.pagination.total, 2);
  assert.equal(second.items[0].title, 'Thiết bị đã đổi tên');
  assert.equal((await catalog.list({ type: 'product', q: 'mới' })).items[0].href, '/san-pham/san-pham-moi');
  items = [];
  assert.equal((await catalog.list({ type: 'product' })).items.length, 0);
});

test('catalog boundary rejects unbounded pages and unknown resource kinds', async () => {
  for (const input of [{ page: 0 }, { page_size: 1000 }, { type: 'private_customer' }, { q: 'x'.repeat(201) }, { purpose: 'anything' }]) {
    assert.ok((await validate(plainToInstance(WebsitePageCatalogQuery, input))).length > 0);
  }
  assert.equal((await validate(plainToInstance(WebsitePageCatalogQuery, { type: 'page', page: '2', page_size: '20' }))).length, 0);
});

test('tag destinations refresh from the public product scope and are not offered as banner placements', async () => {
  let items = [{ name: 'Nhãn hiện có', slug: 'nhan-cu' }], reads = 0;
  const repository = { listPublicTagPages: async () => { reads++; return { items, total: items.length }; } } as unknown as PublicRepository;
  const catalog = new WebsitePageCatalogService({} as KnexService, repository);
  assert.equal((await catalog.list({ type: 'tag', purpose: 'destination' })).items[0].href, '/san-pham/nhan/nhan-cu');
  items = [{ name: 'Nhãn mới', slug: 'nhan-moi' }];
  assert.equal((await catalog.list({ type: 'tag', purpose: 'destination' })).items[0].title, 'Nhãn mới');
  assert.equal((await catalog.list({ type: 'tag', purpose: 'placement' })).pagination.total, 0);
  assert.equal(reads, 2);
});

test('tool pages can publish their structured content without requiring an unrelated article body', () => {
  assert.equal(requiresManagedBodyForPublication('page', 'so-sanh-san-pham'), false);
  assert.equal(requiresManagedBodyForPublication('page', 'ho-tro-lua-chon'), false);
  assert.equal(requiresManagedBodyForPublication('page', 'trang-noi-dung-moi'), true);
  assert.equal(requiresManagedBodyForPublication('news', 'ho-tro-lua-chon'), true);
});

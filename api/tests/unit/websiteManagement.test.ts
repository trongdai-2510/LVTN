import 'reflect-metadata';
import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { WebsiteManagementService } from '../../src/modules/public/websiteManagement.service';
import type { KnexService } from '../../src/db/knex.service';
import { normalizeExtraBlocks } from '../../src/modules/page-content/page-content.guardrails';
import { normalizePublicExtraBlocks, collectExtraBlockImageIds } from '../../src/modules/public/publicContentHelpers';
import type { PublicFileSummary } from '../../src/modules/public/public.types';

test('admin lists newly added drafts on each read and points to the exact owner, never the public search index', async () => {
  let rows = [{ id: 'first', slug: 'first', title: 'Trang thứ nhất', publish_status: 'unpublished', review_status: 'draft' }];
  const connection = { db() {
    let offset = 0, limit = 20;
    const query = { whereNull() { return query; }, where() { return query; }, whereNotIn() { return query; }, orderBy() { return query; }, select() { return query; },
      offset(value: number) { offset = value; return query; }, limit(value: number) { limit = value; return query; }, clone() { return query; },
      count: async () => [{ n: rows.length }], then(resolve: (value: typeof rows) => unknown) { return Promise.resolve(rows.slice(offset, offset + limit)).then(resolve); } };
    return query;
  } } as unknown as KnexService;
  const service = new WebsiteManagementService(connection);
  const first = await service.list({ type: 'page' }, ['page_content.read']);
  assert.equal(first.items[0].state, 'draft');
  assert.equal(first.items[0].sources[0].href, '/page-contents/first');
  rows.unshift({ id: 'new', slug: 'new', title: 'Nội dung vừa thêm', publish_status: 'unpublished', review_status: 'draft' });
  const next = await service.list({ type: 'page' }, ['page_content.read']);
  assert.equal(next.pagination.total, 2);
  assert.equal(next.items[0].sources[0].href, '/page-contents/new');
  rows = rows.slice(1);
  assert.equal((await service.list({ type: 'page' }, ['page_content.read'])).pagination.total, 1);
});

test('a content editor cannot read unpublished products without product read access', async () => {
  const service = new WebsiteManagementService({ db() { throw new Error('Must reject before reading'); } } as unknown as KnexService);
  await assert.rejects(service.list({ type: 'product' }, ['page_content.read']), { code: 'PERMISSION_DENIED' });
});

const pdf = '10000000-0000-4000-8000-000000000001', a = '10000000-0000-4000-8000-000000000002', b = '10000000-0000-4000-8000-000000000003';
test('capability document retains explicit order, tracks references and exposes only active managed files', () => {
  const payload = normalizeExtraBlocks({ blocks: [], document: { pdf_file_id: pdf, page_file_ids: [b, a] } })!;
  assert.deepEqual(payload.document?.page_file_ids, [b, a]);
  assert.deepEqual(normalizeExtraBlocks({ document: { pdf_file_id: pdf, page_file_ids: [b, a] } }), payload);
  assert.deepEqual(collectExtraBlockImageIds(payload), [b, a, pdf]);
  const file = (id: string, mime_type: string) => ({ id, url: `/public/files/${id}`, mime_type, original_filename: id } as PublicFileSummary);
  const result = normalizePublicExtraBlocks(payload, new Map([[pdf, file(pdf, 'application/pdf')], [b, file(b, 'image/png')]]));
  assert.equal(result.document?.pdf?.id, pdf);
  assert.deepEqual(result.document?.pages.map(row => row.id), [b]);
  assert.throws(() => normalizeExtraBlocks({ blocks: [], document: { pdf_file_id: pdf, page_file_ids: [a, a] } }));
  assert.throws(() => normalizeExtraBlocks({ blocks: [], document: { pdf_file_id: 'https://example.com/file.pdf', page_file_ids: [] } }));
  assert.throws(() => normalizeExtraBlocks({ blocks: [], document: { pdf_file_id: null, page_file_ids: Array(61).fill(a) } }));
});

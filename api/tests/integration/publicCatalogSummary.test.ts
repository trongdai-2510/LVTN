import { strict as assert } from 'node:assert';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import type { Knex } from 'knex';

import type { KnexService } from '../../src/db/knex.service';
import { PublicRepository } from '../../src/modules/public/public.repository';
import { PublicService } from '../../src/modules/public/public.service';

test('catalog cards count only public models and retain exact, mixed and empty price summaries', async () => {
  assert.match(process.env.DATABASE_NAME ?? '', /_qa_nia_\d{13}$/);
  assert.equal(process.env.AI_PROVIDER, 'openai');
  assert.equal(process.env.AI_LIVE_REQUESTS_ENABLED, 'true');
  const db: Knex = require('knex')({ client: 'pg', connection: {
    host: process.env.DATABASE_HOST, port: Number(process.env.DATABASE_PORT),
    database: process.env.DATABASE_NAME, user: process.env.DATABASE_USER,
    password: process.env.DATABASE_PASSWORD
  } });
  class RollbackFixture extends Error {}
  try {
    await assert.rejects(db.transaction(async trx => {
      const group = await trx('product_group as g').join('product_category as c', 'c.id', 'g.category_id')
        .whereNull('g.deleted_at').whereNull('c.deleted_at').where('c.status', 'active')
        .where('g.status', 'active').where('g.review_status', 'approved')
        .where('g.publish_status', 'published').select('g.*').first();
      const variant = await trx('product_variant').first();
      assert.ok(group && variant);
      const ids = [randomUUID(), randomUUID(), randomUUID()];
      await trx('product_group').insert(ids.map(id => ({ ...group, id, slug: `qa-card-${id}` })));
      const model = (groupId: string, code: string, amount: number | null, extra = {}) => {
        const id = randomUUID();
        return { ...variant, id, product_group_id: groupId, sku: `QA-${id}`,
          external_code: `QA-${id}`, model_code: code, deleted_at: null,
          status: 'active', review_status: 'approved', publish_status: 'published',
          public_price_mode: amount === null ? 'contact_for_quote' : 'public_price',
          public_price_amount: amount, sort_order: 10, ...extra };
      };
      await trx('product_variant').insert([
        model(ids[0], 'ST-SAME-A', 90000), model(ids[0], 'ST-SAME-B', 90000, { sort_order: 20 }),
        model(ids[0], 'PRIVATE-DRAFT', 1, { review_status: 'draft', publish_status: 'unpublished' }),
        model(ids[0], 'PRIVATE-HIDDEN', 1, { publish_status: 'unpublished' }),
        model(ids[0], 'PRIVATE-INACTIVE', 1, { status: 'inactive' }),
        model(ids[0], 'PRIVATE-DELETED', 1, { deleted_at: new Date() }),
        model(ids[1], 'ST-MIXED', 200000), model(ids[1], '', null)
      ]);
      const repository = new PublicRepository({ db: trx } as unknown as KnexService);
      const service = new PublicService(repository, {} as never, {} as never, {} as never);
      const result = await service.listPublicProductGroups({ ids: ids.join(','), include_facets: 'false' });
      const cards = new Map(result.items.map(item => [item.id, item]));
      assert.equal(cards.size, 3);
      assert.equal(cards.get(ids[0])?.variant_count, 2);
      assert.deepEqual(cards.get(ids[0])?.public_price_summary, {
        display_mode: 'exact_price', display_amount: 90000, priced_variant_count: 2, variant_count: 2
      });
      assert.equal(cards.get(ids[0])?.model_code_summary?.count, 2);
      assert.equal(cards.get(ids[0])?.model_code_summary?.codes[0].code, 'ST-SAME-A');
      assert.equal(cards.get(ids[1])?.variant_count, 2);
      assert.deepEqual(cards.get(ids[1])?.public_price_summary, {
        display_mode: 'from_price', display_amount: 200000, priced_variant_count: 1, variant_count: 2
      });
      assert.equal(cards.get(ids[1])?.model_code_summary?.count, 1);
      assert.equal(cards.get(ids[2])?.variant_count, 0);
      assert.deepEqual(cards.get(ids[2])?.public_price_summary, {
        display_mode: 'contact_for_quote', display_amount: null, priced_variant_count: 0, variant_count: 0
      });
      const filtered = await service.listPublicProductGroups({
        ids: ids.join(','), category_id: `${group.category_id},${group.category_id.toUpperCase()}`, include_facets: 'false'
      });
      assert.equal(filtered.items.length, 3);
      const notFound = (error: unknown) => (error as { statusCode?: number }).statusCode === 404;
      await assert.rejects(service.listPublicProductGroups({
        category_id: `${group.category_id},${randomUUID()}`, include_facets: 'false'
      }), notFound);
      const category = await trx('product_category').where({ id: group.category_id }).first();
      await trx('product_category').where({ id: category.parent_id ?? category.id }).update({ status: 'inactive' });
      await assert.rejects(service.listPublicProductGroups({
        category_id: group.category_id, include_facets: 'false'
      }), notFound);
      throw new RollbackFixture();
    }), RollbackFixture);
  } finally {
    await db.destroy();
  }
});

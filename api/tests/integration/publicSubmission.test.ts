import 'reflect-metadata';
import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { randomUUID } from 'node:crypto';
import knex, { type Knex } from 'knex';
import { createDatabaseConfig } from '../../src/config/database';
import { KnexService } from '../../src/db/knex.service';
import { PublicRepository } from '../../src/modules/public/public.repository';

class ExpectedRollback extends Error {}

test('real PostgreSQL public writes reject identical contacts/quotes and preserve legitimate changed requests (rollback)', async () => {
  const db = knex(createDatabaseConfig());
  try {
    await assert.rejects(db.transaction(async (trx) => {
      // Each repository transaction gets a savepoint in the outer rollback.
      const connection = { db: { transaction: (callback: (nested: Knex.Transaction) => Promise<unknown>) => trx.transaction(callback) } } as unknown as KnexService;
      const repository = new PublicRepository(connection);
      const base = { full_name: `QA recaptcha ${randomUUID()}`, phone: '0901234567', email: 'recaptcha-qa@example.com',
        company_name: null, message: 'Rollback test', ip_address: '127.0.0.1', user_agent: 'reCAPTCHA QA' };
      const contact = { ...base, source_page: '/qa' };
      const before = await trx('contact_request').count('* as count').first();
      await repository.createPublicContactRequest(contact);
      await assert.rejects(repository.createPublicContactRequest(contact), { code: 'PUBLIC_REQUEST_DUPLICATE' });
      const after = await trx('contact_request').count('* as count').first();
      assert.equal(Number(after!.count) - Number(before!.count), 1);
      await repository.createPublicContactRequest({ ...contact, message: 'Different legitimate request' });

      const quote = { ...base, address: null, project_name: null, project_context: null, project_requirements: [], items: [] };
      const first = await repository.createPublicQuoteRequest(quote);
      assert.equal(first.status, 'created');
      await assert.rejects(repository.createPublicQuoteRequest(quote), { code: 'PUBLIC_REQUEST_DUPLICATE' });
      assert.equal(Number((await trx('quote_request').where({ full_name: base.full_name }).count('* as count').first())!.count), 1);
      assert.equal(Number((await trx('customer_profile').where({ full_name: base.full_name }).count('* as count').first())!.count), 1);
      // Check that item comparison protects the product quote flow and doesn't
      // conflate changed quantities. Missing catalogue fixtures fail explicitly.
      const group = await trx('product_group').where({ status: 'active', review_status: 'approved', publish_status: 'published' }).whereNull('deleted_at').first('id');
      assert.ok(group, 'A public product group fixture is required.');
      const item = { product_group_id: group.id as string, product_variant_id: null, quantity: 1,
        quantity_raw: '1', quantity_unit: null, quantity_state: 'confirmed' as const, notes: null };
      const withItems = { ...quote, items: [item] };
      const result = await repository.createPublicQuoteRequest(withItems);
      assert.equal(result.status, 'created');
      await assert.rejects(repository.createPublicQuoteRequest(withItems), { code: 'PUBLIC_REQUEST_DUPLICATE' });
      assert.equal((await repository.createPublicQuoteRequest({ ...withItems, items: [{ ...item, quantity: 2, quantity_raw: '2' }] })).status, 'created');
      throw new ExpectedRollback();
    }), ExpectedRollback);
  } finally { await db.destroy(); }
});

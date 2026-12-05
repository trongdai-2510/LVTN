import { strict as assert } from 'node:assert';
import { test } from 'node:test';

import { resolveCustomerIdentity } from '../../src/modules/customer/customerIdentity';
import type { Knex } from 'knex';

test('a public request can link to an archived customer without restoring the profile', async () => {
  const archivedId = '11111111-1111-4111-8111-111111111111';
  let updates = 0;
  const archived = {
    id: archivedId,
    full_name: 'Nguyen Van A',
    phone: null,
    email: 'customer@example.test',
    company_name: 'Company',
    deleted_at: new Date('2026-01-01T00:00:00.000Z')
  };
  const transaction = Object.assign(
    (_table: string) => ({
      select: async () => [archived],
      whereRaw() { return this; },
      andWhere() { return this; },
      orderByRaw() { return this; },
      orderBy() { return this; },
      forUpdate() { return this; },
      limit() { return this; },
      first: async () => archived,
      where() { return this; },
      update: async () => { updates += 1; }
    }),
    { raw: async () => undefined }
  );
  const resolved = await resolveCustomerIdentity(transaction as unknown as Knex.Transaction, {
    full_name: archived.full_name,
    phone: '0901234567',
    email: archived.email,
    company_name: archived.company_name
  });

  assert.equal(resolved.customer_id, archivedId);
  assert.equal(resolved.review, null);
  assert.equal(updates, 0);
  assert.ok(archived.deleted_at);
});

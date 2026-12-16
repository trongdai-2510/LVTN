import 'reflect-metadata';
import { strict as assert } from 'node:assert';
import { test } from 'node:test';

import type { KnexService } from '../../src/db/knex.service';
import type { LogicUserReferenceRepository } from '../../src/common/users/logic-user-reference.repository';
import { ContactRepository } from '../../src/modules/contact/contact.repository';
import { QuoteRepository } from '../../src/modules/quote/quote.repository';
import { AuthRepository } from '../../src/modules/auth/auth.repository';

test('contact and quote assignment reject an active user without processing rights', async (context) => {
  let role = 'sales_admin';
  context.mock.method(AuthRepository.prototype, 'getUserAccess', async () => ({ roles: [role], permissions: ['contact.read','contact.assign','contact.update_status','quote.read','quote.assign','quote.update_status'] }));
  for (const kind of ['contact', 'quote'] as const) {
    let wrote = false;
    let eligible = false;
    const trx = ((table: string) => {
      const query = {
        select: () => query,
        where: () => query,
        whereNull: () => query,
        forUpdate: () => query,
        forShare: () => query,
        orderBy: () => query,
        whereIn: () => query,
        pluck: async () => ['role-id'],
        then: (resolve: (value: unknown[]) => unknown) => Promise.resolve(table === 'admin_user' ? [{ id: 'actor-id', status: 'active', logic_user_id: 43 }, { id: 'active-user', status: 'active', logic_user_id: 42 }] : table === 'admin_user_role' ? [{ admin_user_id: 'actor-id', admin_role_id: 'role-id' }, { admin_user_id: 'active-user', admin_role_id: 'role-id' }] : []).then(resolve),
        insert: async () => undefined,
        first: async () => table === 'request_followup' ? undefined : table === 'admin_user'
          ? { id: 'active-user', status: 'active', logic_user_id: 42 }
          : { id: 'request-id', deleted_at: null, version: 1, assigned_to: null },
        update: async () => { wrote = true; }
      };
      return query;
    }) as never;
    const knex = {
      db: { transaction: async (run: (transaction: typeof trx) => Promise<unknown>) => run(trx) }
    } as unknown as KnexService;
    const logicUsers = {
      canProcessRequests: async (id: number, read: string, process: string, transaction: unknown) => {
        assert.equal(id, 42);
        assert.equal(read, `${kind}.read`);
        assert.equal(process, `${kind}.update_status`);
        assert.equal(transaction, trx);
        return eligible;
      }
    } as unknown as LogicUserReferenceRepository;
    const repository = kind === 'contact'
      ? new ContactRepository(knex, logicUsers)
      : new QuoteRepository(knex, logicUsers);

    const mutation = { actor_id: 'actor-id', expected_version: 1 };
    role = 'sales_admin';
    assert.equal(await repository.updateAssignee('request-id', 42, mutation), 'not_found');
    assert.equal(wrote, false);
    role = 'super_admin';
    assert.equal(await repository.updateAssignee('request-id', 42, mutation), 'assignee_not_eligible');
    assert.equal(wrote, false);
    eligible = true;
    assert.equal(await repository.updateAssignee('request-id', 42, mutation), 'updated');
    assert.equal(wrote, true);
  }
});

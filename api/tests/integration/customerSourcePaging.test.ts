import 'reflect-metadata';
import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { randomUUID } from 'node:crypto';
import knex from 'knex';
import { createDatabaseConfig } from '../../src/config/database';
import type { KnexService } from '../../src/db/knex.service';
import { LogicUserReferenceRepository } from '../../src/common/users/logic-user-reference.repository';
import { ContactRepository } from '../../src/modules/contact/contact.repository';
import { ContactService } from '../../src/modules/contact/contact.service';
import { QuoteRepository } from '../../src/modules/quote/quote.repository';
import { QuoteService } from '../../src/modules/quote/quote.service';
test('customer source drill-down uses a database filter and stable pagination without counting quote items as requests', async (suite) => {
    assert.match(process.env.DATABASE_NAME ?? '', /_qa_nia_\d{13}$/);
    assert.equal(process.env.AI_PROVIDER, 'openai');
    assert.equal(process.env.AI_LIVE_REQUESTS_ENABLED, 'true');
    const db = knex(createDatabaseConfig());
    class Rollback extends Error {
    }
    try {
        await assert.rejects(db.transaction(async (trx) => {
            const bound = { db: trx } as unknown as KnexService, logic = new LogicUserReferenceRepository(bound), contacts = new ContactService(new ContactRepository(bound, logic), logic), quotes = new QuoteService(new QuoteRepository(bound, logic), logic), customers = [randomUUID(), randomUUID()], name = `QA paged ${randomUUID()}`;
            await trx('customer_profile').insert(customers.map((id, i) => ({ id, full_name: `${name} ${i}` })));
            const group = await trx('product_group').first('id');
            for (const [i, customer] of customers.entries())
                for (const source of ['contact', 'quote']) {
                    const id = randomUUID();
                    await trx(`${source}_request`).insert({ id, customer_id: customer, full_name: `${name} ${i}`, phone: '0901234567', message: 'QA customer source paging', status: 'new' });
                    if (source === 'quote')
                        await trx('quote_item').insert([1, 2].map(quantity => ({ quote_request_id: id, product_group_id: group.id, quantity, quantity_raw: String(quantity), quantity_state: 'confirmed' })));
                }
            for (const [source, service, method] of [['contact', contacts, 'listContacts'], ['quote', quotes, 'listQuotes']] as const) {
                await suite.test(`${source}: only the selected customer contributes to rows and totals`, async () => {
                    const result = await Reflect.apply(service[method as keyof typeof service] as Function, service, [{ q: name, customer_id: customers[0], page_size: 1, page: 1 }]);
                    assert.equal(result.pagination.total, 1);
                    assert.equal(result.items.length, 1);
                    assert.equal(result.items[0].customer_id, customers[0]);
                    const empty = await Reflect.apply(service[method as keyof typeof service] as Function, service, [{ q: name, customer_id: customers[0], page_size: 1, page: 2 }]);
                    assert.equal(empty.items.length, 0);
                    assert.equal(empty.pagination.total, 1);
                });
                await suite.test(`${source}: archive scope preserves the customer filter and rejects malformed IDs`, async () => {
                    const id = randomUUID();
                    await trx(`${source}_request`).insert({ id, customer_id: customers[0], full_name: name, phone: '0901234567', message: 'QA archived source', deleted_at: new Date() });
                    const all = await Reflect.apply(service[method as keyof typeof service] as Function, service, [{ customer_id: customers[0], deleted_scope: 'all', page_size: 100 }]);
                    assert.equal(all.pagination.total, 2);
                    assert.equal(all.items.length, 2);
                    assert.ok(all.items.every((row: {
                        customer_id: string;
                    }) => row.customer_id === customers[0]));
                    const archived = await Reflect.apply(service[method as keyof typeof service] as Function, service, [{ customer_id: customers[0], deleted_scope: 'deleted', page_size: 100 }]);
                    assert.equal(archived.pagination.total, 1);
                    assert.equal(archived.items[0].id, id);
                    for (const invalid of ['invalid', '', null])
                        await assert.rejects(Reflect.apply(service[method as keyof typeof service] as Function, service, [{ customer_id: invalid }]));
                });
                await suite.test(`${source}: equal timestamps have an explicit ID tie breaker across pages`, async () => {
                    const ids = [randomUUID(), randomUUID(), randomUUID()].sort(), stamp = new Date('2030-01-01T00:00:00Z');
                    await trx(`${source}_request`).insert(ids.map(id => ({ id, customer_id: customers[1], full_name: `${name} tied`, phone: '0901234567', message: 'QA tied timestamps', created_at: stamp })));
                    const actual: string[] = [];
                    for (const page of [1, 2, 3]) {
                        const result = await Reflect.apply(service[method as keyof typeof service] as Function, service, [{ q: `${name} tied`, customer_id: customers[1], page_size: 1, page }]);
                        assert.equal(result.pagination.total, 3);
                        actual.push(result.items[0].id);
                    }
                    assert.deepEqual(actual, [...ids].reverse());
                });
            }
            throw new Rollback();
        }), Rollback);
    }
    finally {
        await db.destroy();
    }
});

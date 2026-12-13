import 'reflect-metadata';
import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { randomUUID } from 'node:crypto';
import knex, { type Knex } from 'knex';
import { createDatabaseConfig } from '../../src/config/database';
import { loadProductChildSource, mutateProductChild } from '../../src/modules/product-group/productChildRevision';
import { productChildFingerprint, type ProductChildEdit } from '../../src/modules/product-group/productChildRevisionPolicy';
import { PublicRepository } from '../../src/modules/public/public.repository';
import type { KnexService } from '../../src/db/knex.service';
test('product child revision core binds exact sources, current grants and immutable commands in one transaction', async (suite) => {
    assert.match(process.env.DATABASE_NAME ?? '', /_qa_nia_\d{13}$/);
    assert.equal(process.env.AI_PROVIDER, 'openai');
    assert.equal(process.env.AI_LIVE_REQUESTS_ENABLED, 'true');
    const db = knex(createDatabaseConfig());
    class Rollback extends Error {
    }
    try {
        await assert.rejects(db.transaction(async (trx) => {
            const group = randomUUID(), variant = randomUUID(), attribute = randomUUID(), actor = randomUUID(), role = randomUUID();
            const category = await trx('product_category as c').join('product_category as p','p.id','c.parent_id').where({'c.status':'active','p.status':'active'}).whereNull('c.deleted_at').whereNull('p.deleted_at').whereNull('p.parent_id').first('c.id');
            await trx('product_group').insert({ id: group, name: 'QA child core', slug: `qa-child-core-${group}`, category_id: category.id, status: 'active', review_status: 'approved', publish_status: 'published', updated_at: new Date('2026-01-01T00:00:00Z') });
            await trx('product_variant').insert({ id: variant, product_group_id: group, sku: `PRIVATE-${variant}`, model_code: `Maker-${variant}`, variant_name: 'QA approved model', status: 'active', review_status: 'approved', publish_status: 'published' });
            await trx('variant_attribute').insert({ id: attribute, product_variant_id: variant, attribute_name: 'Công suất', attribute_value: '100 W' });
            await trx('admin_role').insert({ id: role, code: `qa_core_${role.slice(0, 8)}`, name: 'QA child core', status: 'active' });
            const permissions = await trx('admin_permission').whereIn('code', ['product_variant.read', 'product_variant.update']).select('id');
            assert.equal(permissions.length, 2);
            await trx('admin_role_permission').insert(permissions.map(row => ({ admin_role_id: role, admin_permission_id: row.id })));
            await trx('admin_user').insert({ id: actor, email: `${actor}@qa.invalid`, display_name: 'QA child core', password_hash: 'not-a-login-hash', status: 'active' });
            await trx('admin_user_role').insert({ admin_user_id: actor, admin_role_id: role });
            const edit: ProductChildEdit = { kind: 'attribute.update', variant_id: variant, record_id: attribute, values: { attribute_value: '150 W' } };
            const fingerprint = async (transaction: Knex.Transaction) => productChildFingerprint(await loadProductChildSource(transaction, group, 'attributes', variant, 'share'));
            const unused = async () => { throw new Error('Published writes must never invoke the ordinary draft operation'); };
            async function isolated(name: string, body: (transaction: Knex.Transaction) => Promise<void>) { await suite.test(name, async () => assert.rejects(trx.transaction(async (transaction) => { await body(transaction); throw new Rollback(); }), Rollback)); }
            await isolated('public views preserve the preview while publication lifecycle changes invalidate it', async (transaction) => {
                const before = await fingerprint(transaction);
                const publicSite = new PublicRepository({db:transaction} as unknown as KnexService);
                assert.equal(await publicSite.incrementPublicProductGroupViewCount(group),1);
                assert.equal(await fingerprint(transaction),before);
                await transaction('product_group').where({id:group}).update({publish_status:'unpublished'});
                await transaction('product_group').where({id:group}).update({publish_status:'published'});
                assert.notEqual(await fingerprint(transaction),before);
            });
            await isolated('publishable edits store one proposal/event/audit and retries never touch approved data', async (transaction) => {
                const input = { group_id: group, actor_id: actor, edit, expected_fingerprint: await fingerprint(transaction) };
                const first = await mutateProductChild(transaction, input, unused), retry = await mutateProductChild(transaction, input, unused);
                assert.equal(first.kind, 'pending_review');
                assert.equal(retry.kind, 'pending_review');
                if (first.kind !== 'pending_review' || retry.kind !== 'pending_review')
                    throw new Error('Expected proposals');
                assert.equal(first.revision.id, retry.revision.id);
                assert.equal((await transaction('variant_attribute').where({ id: attribute }).first()).attribute_value, '100 W');
                assert.equal((await transaction('product_variant').where({ id: variant }).first()).publish_status, 'published');
                const persisted = await transaction('product_group_revision').where({ id: first.revision.id }).first();
                assert.equal(productChildFingerprint(persisted.base_snapshot), persisted.base_fingerprint);
                assert.equal(Number((await transaction('audit_log').where({ entity_id: first.revision.id, action: 'create' }).count('* as count').first())?.count), 1);
                assert.equal(Number((await transaction('business_event').where({ source_record_id: first.revision.id, type: 'review_requested' }).count('* as count').first())?.count), 1);
                await assert.rejects(transaction.transaction(child => child('product_group_revision').where({ id: first.revision.id }).update({ patch: { child_edit: { ...edit, values: { attribute_value: '999 W' } } } })), /immutable/);
            });
            await isolated('a changed source or a missing preview version refuses the proposal before any write', async (transaction) => {
                const previous = await fingerprint(transaction);
                await transaction('variant_attribute').where({ id: attribute }).update({ attribute_value: '120 W' });
                for (const expected_fingerprint of [previous, undefined])
                    await assert.rejects(mutateProductChild(transaction, { group_id: group, actor_id: actor, edit, expected_fingerprint }, unused), { code: 'PRODUCT_REVISION_STALE' });
                assert.equal(Number((await transaction('product_group_revision').where({ product_group_id: group }).count('* as count').first())?.count), 0);
            });
            await isolated('role permission revocation takes effect inside the mutation even when a previous preview exists', async (transaction) => {
                const previous = await fingerprint(transaction), permission = await transaction('admin_permission').where({ code: 'product_variant.update' }).first('id');
                await transaction('admin_role_permission').where({ admin_role_id: role, admin_permission_id: permission.id }).delete();
                await assert.rejects(mutateProductChild(transaction, { group_id: group, actor_id: actor, edit, expected_fingerprint: previous }, unused), { code: 'AUTH_FORBIDDEN' });
            });
            await isolated('draft model attributes under a published parent retain the existing direct-edit workflow', async (transaction) => {
                await transaction('product_variant').where({ id: variant }).update({ review_status: 'draft', publish_status: 'unpublished' });
                const result = await mutateProductChild(transaction, { group_id: group, actor_id: actor, edit }, async (current) => { await current('variant_attribute').where({ id: attribute }).update({ attribute_value: '150 W' }); return { saved: true }; });
                assert.deepEqual(result, { kind: 'applied', result: { saved: true } });
                assert.equal((await transaction('variant_attribute').where({ id: attribute }).first()).attribute_value, '150 W');
                assert.equal(Number((await transaction('product_group_revision').where({ product_group_id: group }).count('* as count').first())?.count), 0);
            });
            await isolated('an inactive parent cannot receive a draft write after the earlier service check',async transaction=>{
                await transaction('product_group').where({id:group}).update({status:'inactive'});
                await transaction('product_variant').where({id:variant}).update({review_status:'draft',publish_status:'unpublished'});
                await assert.rejects(mutateProductChild(transaction,{group_id:group,actor_id:actor,edit},async()=>({saved:true})),{code:'PRODUCT_REVISION_SOURCE_CHANGED'});
            });
            await isolated('an unexpectedly oversized draft result rolls back inside the business transaction',async transaction=>{
                await transaction('product_variant').where({id:variant}).update({review_status:'draft',publish_status:'unpublished'});
                await assert.rejects(mutateProductChild(transaction,{group_id:group,actor_id:actor,edit},async current=>{
                    await current('variant_attribute').where({id:attribute}).update({attribute_value:'x'.repeat(1048576)});return{saved:true};
                }),{code:'PRODUCT_CHILD_REVISION_LIMIT'});
                assert.equal((await transaction('variant_attribute').where({id:attribute}).first()).attribute_value,'100 W');
            });
            await isolated('audit failure rolls back the proposal and its event/outbox atomically', async (transaction) => {
                const before = await fingerprint(transaction), trigger = `qa_child_failure_${randomUUID().replaceAll('-', '')}`;
                await transaction.raw(`CREATE FUNCTION ${trigger}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.actor_id='${actor}' THEN RAISE EXCEPTION 'qa child audit failure'; END IF; RETURN NEW; END $$; CREATE TRIGGER ${trigger} BEFORE INSERT ON audit_log FOR EACH ROW EXECUTE FUNCTION ${trigger}()`);
                await assert.rejects(mutateProductChild(transaction, { group_id: group, actor_id: actor, edit, expected_fingerprint: before }, unused), /qa child audit failure/);
                assert.equal(Number((await transaction('product_group_revision').where({ product_group_id: group }).count('* as count').first())?.count), 0);
                assert.equal(await fingerprint(transaction), before);
            });
            throw new Rollback();
        }), Rollback);
    }
    finally {
        await db.destroy();
    }
});

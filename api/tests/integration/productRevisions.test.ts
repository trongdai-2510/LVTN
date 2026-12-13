import 'reflect-metadata';
import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { randomUUID } from 'node:crypto';
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../../src/app.module';
import { KnexService } from '../../src/db/knex.service';
import { ProductGroupService } from '../../src/modules/product-group/product-group.service';
import { ProductRevisionService } from '../../src/modules/product-group/productRevision.service';
import { PublicService } from '../../src/modules/public/public.service';
import { AuthRepository } from '../../src/modules/auth/auth.repository';
import type { CurrentUser } from '../../src/common/auth/auth.types';
import { NiaService } from '../../src/modules/nia/nia.service';
import { NiaActions } from '../../src/modules/nia/nia.actions';
import { NiaTools } from '../../src/modules/nia/nia.tools';

test('published product revisions preserve the live row until an authorized atomic review', async (suite) => {
  assert.match(process.env.DATABASE_NAME ?? '', /_qa_nia_\d{13}$/);
  assert.equal(process.env.AI_PROVIDER, 'openai'); assert.equal(process.env.AI_LIVE_REQUESTS_ENABLED, 'true');
  const app = await NestFactory.create(AppModule, { logger: false });
  await app.init();
  const connection = app.get(KnexService);
  const db = connection.db;
  const groups = app.get(ProductGroupService);
  const revisions = app.get(ProductRevisionService);
  const publicSite = app.get(PublicService);
  const authorId = randomUUID(); const reviewerId = randomUUID(); const roleId = randomUUID(); const productId = randomUUID();
  try {
    assert.equal((await db.raw('select current_database() as name')).rows[0].name, process.env.DATABASE_NAME);
    const published = await publicSite.listPublicProductGroups({ page: 1, page_size: 1 });
    const publicProduct = published.items[0];
    assert.ok(publicProduct, 'QA needs a real public product with usable references');
    const source = await db('product_group').where({ id: publicProduct.id }).first();
    await db('product_group').insert({ ...source, id: productId, slug: `qa-revision-${productId}`, name: 'QA revision live', view_count: 0, created_at: db.fn.now(), updated_at: db.fn.now() });
    await db('admin_role').insert({ id: roleId, code: `qa_revision_${roleId.slice(0, 8)}`, name: 'QA revision editor', status: 'active' });
    const permissionRows = await db('admin_permission').whereIn('code', ['ai.use', 'product_group.read', 'product_group.update']).select('id');
    await db('admin_role_permission').insert(permissionRows.map((row) => ({ admin_role_id: roleId, admin_permission_id: row.id })));
    await db('admin_user').insert([authorId, reviewerId].map((id) => ({ id, email: `${id}@qa.invalid`, display_name: 'QA revision actor', password_hash: 'not-a-login-hash', status: 'active' })));
    const superRole = await db('admin_role').where({ code: 'super_admin' }).first('id');
    await db('admin_user_role').insert([{ admin_user_id: authorId, admin_role_id: roleId }, { admin_user_id: reviewerId, admin_role_id: superRole.id }]);
    async function actor(id: string): Promise<CurrentUser> { return { id, email: '', display_name: 'QA', status: 'active', ...await new AuthRepository(connection).getUserAccess(id) }; }
    async function submit(name: string) {
      const row = await db('product_group').where({ id: productId }).first();
      const response = await groups.updateProductGroup(productId, { name, expected_updated_at: new Date(row.updated_at).toISOString() }, await actor(authorId));
      assert.ok('revision' in response);
      return response.revision;
    }
    async function liveName() { return (await publicSite.getPublicProductGroupDetail(`qa-revision-${productId}`)).product_group.name; }
    let initialRevision: { id: string };
    await suite.test('missing version is rejected; concurrent identical saves create one pending revision without changing public data', async () => {
      await assert.rejects(groups.updateProductGroup(productId, { name: 'Unsafe no version' }, await actor(authorId)), { code: 'PRODUCT_REVISION_STALE' });
      const results = await Promise.all([submit('QA proposed one'), submit('QA proposed one')]);
      assert.equal(results[0].id, results[1].id); initialRevision = results[0];
      const listed = (await revisions.list(productId,reviewerId)).items.find((item) => item.id === initialRevision.id);
      assert.equal(listed?.author_name, 'QA revision actor');
      assert.equal(listed?.is_stale, false);
      assert.equal((await db('product_group_revision').where({ product_group_id: productId }).count('* as total').first())!.total, '1');
      assert.equal(await liveName(), 'QA revision live');
      const row = await db('product_group').where({ id: productId }).first();
      assert.equal(row.review_status, 'approved'); assert.equal(row.publish_status, 'published');
      await groups.updateProductGroup(productId, { name: ' QA revision live ', expected_updated_at: new Date(row.updated_at).toISOString() }, await actor(authorId));
      assert.equal(Number((await db('product_group_revision').where({ product_group_id: productId }).count('* as total').first())!.total), 1);
      await assert.rejects(db('product_group_revision').where({ id: initialRevision.id }).update({ patch: { name: 'Tampered' } }), /immutable/);
    });
    await suite.test('the review queue is restricted, paginated and contains no raw draft payloads', async () => {
      await assert.rejects(revisions.pending(authorId), { code: 'AUTH_FORBIDDEN' });
      await assert.rejects(revisions.pending(reviewerId, { page_size: 51 }), { code: 'VALIDATION_ERROR' });
      const queue = await revisions.pending(reviewerId, { q: `qa-revision-${productId}`, page_size: 1 });
      assert.equal(queue.pagination.total, 1);
      assert.equal(queue.items[0].id, initialRevision.id);
      assert.equal(queue.items[0].is_stale, false);
      assert.equal(queue.items[0].change_kind, 'product');
      assert.ok(!('base_snapshot' in queue.items[0]) && !('patch' in queue.items[0]));
      assert.equal((await revisions.pending(reviewerId, { q: `qa-revision-${productId}`, page_size: 1, page: 2 })).items.length, 0);
    });
    await suite.test('an editor cannot self-publish and a reject retains both the live row and the original patch', async () => {
      await assert.rejects(revisions.decide(productId, initialRevision.id, authorId, 'publish'), { code: 'AUTH_FORBIDDEN' });
      await assert.rejects(revisions.decide(productId, initialRevision.id, reviewerId, 'reject', ' '), { code: 'VALIDATION_ERROR' });
      await revisions.decide(productId, initialRevision.id, reviewerId, 'reject', 'Cần chỉnh lại nội dung');
      const saved = await db('product_group_revision').where({ id: initialRevision.id }).first();
      assert.equal(saved.status, 'rejected'); assert.equal(saved.patch.name, 'QA proposed one');
      assert.equal(saved.review_reason, 'Cần chỉnh lại nội dung'); assert.equal(await liveName(), 'QA revision live');
    });
    await suite.test('a new revision publishes atomically and duplicate approval does not duplicate audit or work', async () => {
      const next = await submit('QA approved replacement');
      const result = await revisions.decide(productId, next.id, reviewerId, 'publish');
      assert.equal(result.revision.status, 'published'); assert.equal(await liveName(), 'QA approved replacement');
      assert.equal((await revisions.decide(productId, next.id, reviewerId, 'publish')).replayed, true);
      assert.equal(Number((await db('audit_log').where({ entity_type: 'product_group_revision', entity_id: next.id }).count('* as total').first())!.total), 2);
    });
    await suite.test('competing revisions detect a changed live source instead of overwriting an earlier publication', async () => {
      const first = await submit('QA first competing'); const second = await submit('QA second competing');
      await revisions.decide(productId, first.id, reviewerId, 'publish');
      const queue = await revisions.pending(reviewerId, { q: `qa-revision-${productId}` });
      assert.equal(queue.items.find((item) => item.id === second.id)?.is_stale, true);
      await assert.rejects(revisions.decide(productId, second.id, reviewerId, 'publish'), { code: 'PRODUCT_REVISION_STALE' });
      assert.equal(await liveName(), 'QA first competing');
      assert.equal((await db('product_group_revision').where({ id: second.id }).first()).status, 'pending_review');
      assert.equal((await revisions.list(productId,reviewerId)).items.find((item) => item.id === second.id)?.is_stale, true);
    });
    await suite.test('author permission revocation invalidates publication of a pending revision', async () => {
      const next = await submit('QA revoked author');
      const permission = await db('admin_permission').where({ code: 'product_group.update' }).first('id');
      await db('admin_role_permission').where({ admin_role_id: roleId, admin_permission_id: permission.id }).delete();
      await assert.rejects(revisions.decide(productId, next.id, reviewerId, 'publish'), { code: 'AUTH_FORBIDDEN' });
      assert.equal(await liveName(), 'QA first competing');
      await db('admin_role_permission').insert({ admin_role_id: roleId, admin_permission_id: permission.id });
    });
    await suite.test('audit failure rolls back the live update and leaves the revision pending in the same transaction', async () => {
      const next = await submit('QA must roll back');
      class ExpectedRollback extends Error {}
      await assert.rejects(db.transaction(async (trx) => {
        await trx.raw("CREATE FUNCTION pg_temp.revision_reject_audit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'QA revision audit unavailable'; END $$");
        await trx.raw('CREATE TRIGGER revision_qa_reject_audit BEFORE INSERT ON audit_log FOR EACH ROW EXECUTE FUNCTION pg_temp.revision_reject_audit()');
        const bound = new ProductRevisionService({ db: trx } as unknown as KnexService);
        await assert.rejects(bound.decide(productId, next.id, reviewerId, 'publish'), /QA revision audit unavailable/);
        assert.equal((await trx('product_group').where({ id: productId }).first()).name, 'QA first competing');
        assert.equal((await trx('product_group_revision').where({ id: next.id }).first()).status, 'pending_review');
        throw new ExpectedRollback();
      }), ExpectedRollback);
      assert.equal(await liveName(), 'QA first competing');
    });
    await suite.test('NIA confirmation creates a pending revision and never publishes generated product copy', async () => {
      const current = await db('product_group').where({ id: productId }).first('short_description');
      const before = Number((await db('product_group_revision').where({ product_group_id: productId }).count('* as total').first())!.total);
      const conversation = await app.get(NiaService).create(authorId, 'QA NIA product draft');
      const actions = app.get(NiaActions);
      const proposal = await actions.prepare(conversation.id, authorId, { resource: 'product', target_id: productId, operation: 'description', value: 'Bản nháp NIA cần người duyệt kiểm tra.' }, randomUUID());
      assert.equal(Number((await db('product_group_revision').where({ product_group_id: productId }).count('* as total').first())!.total), before);
      const outcome = await actions.confirm(proposal.id, authorId);
      assert.equal(outcome.result?.state, 'pending_review');
      assert.ok(outcome.result?.revision_id);
      assert.equal((await db('product_group').where({ id: productId }).first()).short_description, current.short_description);
      await actions.confirm(proposal.id, authorId);
      assert.equal(Number((await db('product_group_revision').where({ product_group_id: productId }).count('* as total').first())!.total), before + 1);
      const evidence = await app.get(NiaTools).execute('product_revisions', { id: productId }, authorId);
      assert.ok(JSON.stringify(evidence.data).includes('pending_review'));
      const pending = (await actions.list(conversation.id, authorId)).find((item) => item.id === proposal.id)!;
      assert.equal((pending.result as { review_status?: string } | null)?.review_status, 'pending_review');
      await revisions.decide(productId, outcome.result!.revision_id!, reviewerId, 'publish');
      const reviewed = (await actions.list(conversation.id, authorId)).find((item) => item.id === proposal.id)!;
      assert.equal((reviewed.result as { review_status?: string } | null)?.review_status, 'published');
    });
  } finally {
    await db('product_group').where({ id: productId }).update({ deleted_at: db.fn.now() });
    await app.close();
  }
});

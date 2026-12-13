import 'reflect-metadata';
import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { randomUUID } from 'node:crypto';
import knex from 'knex';
import { createDatabaseConfig } from '../../src/config/database';
import { KnexService } from '../../src/db/knex.service';
import { LogicUserReferenceRepository } from '../../src/common/users/logic-user-reference.repository';
import { AuthRepository } from '../../src/modules/auth/auth.repository';
import { authorizeEffectiveActor } from '../../src/common/permissions/effective-access';
import { PublicRepository } from '../../src/modules/public/public.repository';
import { ContactRepository } from '../../src/modules/contact/contact.repository';
import { ContactService } from '../../src/modules/contact/contact.service';
import { QuoteRepository } from '../../src/modules/quote/quote.repository';
import { QuoteService } from '../../src/modules/quote/quote.service';
import { RequestWorkService } from '../../src/modules/request-work/requestWork.service';
import type { CurrentUser } from '../../src/common/auth/auth.types';

test('request work: real PostgreSQL version, immutable history, idempotency and permission concurrency', async suite => {
  assert.match(process.env.DATABASE_NAME ?? '', /_qa_nia_\d{13}$/);
  assert.equal(process.env.AI_PROVIDER, 'openai'); assert.equal(process.env.AI_LIVE_REQUESTS_ENABLED, 'true');
  const db = knex(createDatabaseConfig());
  const connection = { db } as unknown as KnexService;
  const work = new RequestWorkService(connection); const publicRepo = new PublicRepository(connection);
  const actorId = randomUUID(), targetId = randomUUID(), viewerId = randomUUID(), roleId = randomUUID(), viewerRoleId = randomUUID();
  const ids: Array<{ source: 'contact' | 'quote'; id: string }> = [];
  const logic = new LogicUserReferenceRepository(connection);
  const contact = new ContactService(new ContactRepository(connection, logic), logic);
  const quote = new QuoteService(new QuoteRepository(connection, logic), logic);
  async function actor(id: string): Promise<CurrentUser> { return { id, email: '', display_name: 'QA work', status: 'active', ...await new AuthRepository(connection).getUserAccess(id) }; }
  const get = async (source: string, id: string) => db(`${source}_request`).where({ id }).first();
  const events = async (id: string, type?: string) => { const query = db('business_event').where({ source_record_id: id }); if (type) query.where({ type }); return Number((await query.count('* as total').first())!.total); };
  try {
    assert.equal((await db.raw('select current_database() as name')).rows[0].name, process.env.DATABASE_NAME);
    const superRole = await db('admin_role').where({ code: 'super_admin' }).first('id'); assert.ok(superRole);
    await db('admin_role').insert([{ id: roleId, code: `qa_work_${roleId}`, name: 'QA request processor', status: 'active' }, { id: viewerRoleId, code: `qa_work_${viewerRoleId}`, name: 'QA request reader', status: 'active' }]);
    for (const [id, codes] of [[roleId, ['contact.read','contact.update_status','quote.read','quote.update_status']], [viewerRoleId, ['contact.read','quote.read']]] as const) {
      const permissions = await db('admin_permission').whereIn('code', [...codes]).select('id');
      await db('admin_role_permission').insert(permissions.map(p => ({ admin_role_id: id, admin_permission_id: p.id })));
    }
    await db('admin_user').insert([actorId,targetId,viewerId].map(id => ({ id, email: `${id}@qa.invalid`, display_name: 'QA request work', password_hash: 'not-a-login-hash', status: 'active' })));
    await db('admin_user_role').insert([{ admin_user_id: actorId, admin_role_id: superRole.id },{ admin_user_id: targetId, admin_role_id: roleId },{ admin_user_id: viewerId, admin_role_id: viewerRoleId }]);
    const target = await db('admin_user').where({ id: targetId }).first('logic_user_id');
    const group = await db('product_group').where({ status: 'active', review_status: 'approved', publish_status: 'published' }).whereNull('deleted_at').first('id'); assert.ok(group);
    for (const source of ['contact','quote'] as const) {
      const input = { full_name: `QA request ${randomUUID()}`, phone: '0901234567', email: `${randomUUID()}@qa.invalid`, company_name: null, message: 'QA confirmed activity', ip_address: null, user_agent: null };
      const result = source === 'contact' ? await publicRepo.createPublicContactRequest({ ...input, source_page: '/qa' }) : await publicRepo.createPublicQuoteRequest({ ...input, address: null, project_name: null, project_context: null, project_requirements: [], items: [{ product_group_id: group.id, product_variant_id: null, quantity: 1, quantity_raw: '1', quantity_unit: null, quantity_state: 'confirmed', notes: null }] });
      const id: string = 'id' in result ? result.id : result.status === 'created' ? result.quote_request.id : ''; assert.ok(id); ids.push({ source, id });
      const service = source === 'contact' ? contact : quote;
      await suite.test(`${source}: creation event and outbox committed with source`, async () => {
        assert.equal(await events(id, 'created'), 1);
        assert.equal(Number((await db('event_outbox as o').join('business_event as e','e.id','o.event_id').where('e.source_record_id',id).count('* as total').first())!.total), 1);
      });
      await suite.test(`${source}: missing/stale versions and concurrent saves cannot silently overwrite`, async () => {
        const user = await actor(actorId), before = await get(source,id);
        await assert.rejects(service.updateStatus(id, { status: 'done', expected_version: 0 }, user), { code: 'REQUEST_VERSION_CONFLICT' });
        const outcomes = await Promise.allSettled(['in_progress','done'].map(status => service.updateStatus(id, { status: status as 'done', expected_version: before.version }, user)));
        assert.equal(outcomes.filter(x => x.status === 'fulfilled').length, 1);
        assert.equal((outcomes.find(x => x.status === 'rejected') as PromiseRejectedResult).reason.code, 'REQUEST_VERSION_CONFLICT');
        assert.equal((await get(source,id)).version, before.version + 1); assert.equal(await events(id,'status_changed'), 1);
      });
      await suite.test(`${source}: assignment requires recipient current permissions and a source version`, async () => {
        const before = await get(source,id); const user = await actor(actorId);
        const permission = await db('admin_permission').where({ code: `${source}.update_status` }).first('id');
        await db('admin_role_permission').where({ admin_role_id: roleId, admin_permission_id: permission.id }).delete();
        await assert.rejects(service.updateAssignee(id, { assigned_to: target.logic_user_id, expected_version: before.version }, user), { statusCode: 409 });
        assert.equal(await events(id,'assignee_changed'), 0);
        await db('admin_role_permission').insert({ admin_role_id: roleId, admin_permission_id: permission.id });
        await service.updateAssignee(id, { assigned_to: target.logic_user_id, expected_version: before.version }, user);
        assert.equal((await get(source,id)).assigned_to, target.logic_user_id); assert.equal(await events(id,'assignee_changed'), 1);
      });
      await suite.test(`${source}: concurrent note retries create one real note and one event`, async () => {
        const user = await actor(actorId), request_key = randomUUID(), note_text = `QA note ${randomUUID()}`;
        await Promise.all([service.createInternalNote(id,{ request_key,note_text },user),service.createInternalNote(id,{ request_key,note_text },user)]);
        assert.equal(Number((await db(`${source}_internal_note`).where({ [`${source}_id`]: id, note_text }).count('* as total').first())!.total), 1);
        assert.equal(await events(id,'internal_note_added'),1);
        await assert.rejects(service.createInternalNote(id,{ request_key,note_text: 'Different' },user), { code: 'REQUEST_KEY_CONFLICT' });
        await assert.rejects(db('request_mutation').where({ actor_id: actorId,request_key }).update({ content_hash: 'x' }), /immutable/);
      });
      await suite.test(`${source}: confirmed interactions persist, replay and respect separate read permissions`, async () => {
        const input = { request_key: randomUUID(), channel: 'phone', outcome: 'waiting_customer', occurred_at: new Date(Date.now()-60000).toISOString(), confirmed: true, summary: 'QA verified human conversation', needed_info: 'Load details', next_step: 'Customer supplies details' };
        const result = await Promise.all([work.record(source,id,actorId,input),work.record(source,id,actorId,input)]);
        assert.equal(result[0].interaction_id,result[1].interaction_id); assert.equal(result.filter(x=>x.replayed).length,1);
        assert.equal(await events(id,'interaction_recorded'),1);
        const history = await work.timeline(source,id,actorId); assert.equal(history.interactions[0].summary,input.summary);
        const limited = await work.timeline(source,id,viewerId); assert.equal(limited.interactions.length,0); assert.ok(!JSON.stringify(limited).includes(input.summary));
        await assert.rejects(work.record(source,id,viewerId,{...input,request_key:randomUUID()}),{code:'AUTH_FORBIDDEN'});
        await assert.rejects(db('request_interaction').where({ id: result[0].interaction_id }).update({ summary: 'tampered' }), /immutable/);
        const event = await db('business_event').where({ source_record_id:id,type:'created' }).first('id');
        await assert.rejects(db('business_event').where({id:event.id}).update({ [`${source}_id`]:null }),/rewire/);
      });
      await suite.test(`${source}: an audit failure rolls back source version, interaction, event and outbox together`, async () => {
        const before = await get(source,id), count = await events(id);
        class ExpectedRollback extends Error {}
        await assert.rejects(db.transaction(async trx => {
          await trx.raw("CREATE FUNCTION pg_temp.work_reject_audit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'QA work audit unavailable'; END $$");
          await trx.raw('CREATE TRIGGER work_reject_audit BEFORE INSERT ON audit_log FOR EACH ROW EXECUTE FUNCTION pg_temp.work_reject_audit()');
          const bound = new RequestWorkService({ db:trx } as unknown as KnexService);
          await assert.rejects(bound.record(source,id,actorId,{request_key:randomUUID(),channel:'phone',outcome:'connected',occurred_at:new Date().toISOString(),confirmed:true,summary:'Must roll back'}),/QA work audit unavailable/);
          throw new ExpectedRollback();
        }),ExpectedRollback);
        assert.equal((await get(source,id)).version,before.version); assert.equal(await events(id),count);
      });
    }
    await suite.test('existing account administration lock order does not deadlock with permission checks', async () => {
      let release!: () => void, locked!: () => void;
      const gate = new Promise<void>(resolve => {release=resolve;}), ready = new Promise<void>(resolve => {locked=resolve;});
      const writer = db.transaction(async trx => { await trx.raw("SET LOCAL statement_timeout='3s'"); await trx('admin_role').where({id:roleId}).forUpdate().first(); locked(); await gate; await trx('admin_user').where({id:targetId}).update({display_name:'QA actor renamed'}); });
      await ready;
      const reader = db.transaction(async trx => { await trx.raw("SET LOCAL statement_timeout='3s'"); return authorizeEffectiveActor(trx,targetId,['contact.read']); });
      await new Promise(resolve=>setTimeout(resolve,50)); release();
      await Promise.all([writer,reader]);
    });
    await suite.test('assignment locks both actor and recipient roles before either account', async () => {
      const { id } = ids.find(item => item.source === 'contact')!;
      let release!: () => void, locked!: () => void;
      const gate = new Promise<void>(resolve => { release=resolve; }), ready = new Promise<void>(resolve => { locked=resolve; });
      const writer = db.transaction(async trx => {
        await trx.raw("SET LOCAL statement_timeout='3s'");
        await trx('admin_role').where({id:roleId}).forUpdate().first(); locked(); await gate;
        await trx('admin_user').where({id:actorId}).update({display_name:'QA manager changed account'});
      });
      await ready;
      const before = await get('contact',id);
      const assignment = contact.updateAssignee(id,{assigned_to:target.logic_user_id,expected_version:before.version},await actor(actorId));
      await new Promise(resolve=>setTimeout(resolve,50)); release();
      await Promise.all([writer,assignment]);
    });
    await suite.test('a role permission revocation waits for an authorized write then denies subsequent writes', async () => {
      const { id } = ids.find(item => item.source === 'contact')!;
      const permission = await db('admin_permission').where({code:'contact.update_status'}).first('id');
      const before = await get('contact',id); const user = await actor(targetId);
      let committed = false;
      let revocation!: Promise<unknown>;
      await db.transaction(async trx => {
        await authorizeEffectiveActor(trx,targetId,['contact.read','contact.update_status']);
        revocation = db.transaction(async other => {
          await other('admin_role').where({id:roleId}).forUpdate().first();
          await other('admin_role_permission').where({admin_role_id:roleId,admin_permission_id:permission.id}).delete();
          committed=true;
        });
        await new Promise(resolve=>setTimeout(resolve,50)); assert.equal(committed,false);
        const bound = {db:trx} as unknown as KnexService;
        const refs = new LogicUserReferenceRepository(bound);
        await new ContactService(new ContactRepository(bound,refs),refs).updateStatus(id,{status:before.status==='done'?'in_progress':'done',expected_version:before.version},user);
      });
      await revocation; assert.equal(committed,true);
      await assert.rejects(contact.updateStatus(id,{status:'new',expected_version:(await get('contact',id)).version},user),{code:'AUTH_FORBIDDEN'});
      await db('admin_role_permission').insert({admin_role_id:roleId,admin_permission_id:permission.id});
    });
    await suite.test('permanent deletion clears sensitive interactions and retains immutable minimal event tombstones', async () => {
      for (const { source, id } of ids) {
        const user = await actor(actorId);
        if (!(await get(source,id)).deleted_at) await (source === 'contact' ? contact.archiveContact(id,user) : quote.archiveQuote(id,user));
        await (source === 'contact' ? contact.permanentlyDeleteContact(id,user) : quote.permanentlyDeleteQuote(id,user));
        assert.equal(await get(source,id),undefined);
        assert.equal(Number((await db('request_interaction').where({[`${source}_id`]:id}).count('* as total').first())!.total),0);
        const history = await db('business_event').where({source_record_id:id});
        assert.ok(history.length > 0); assert.ok(history.every(e => e[`${source}_id`] === null));
        await assert.rejects(work.timeline(source,id,actorId),{code:'NOT_FOUND'});
      }
    });
  } finally {
    for(const {source,id}of ids) await db(`${source}_request`).where({id}).delete();
    await db('admin_user').whereIn('id',[actorId,targetId,viewerId]).update({status:'locked'});
    await db.destroy();
  }
});

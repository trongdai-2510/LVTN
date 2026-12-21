const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict'), { randomUUID } = require('node:crypto');
const root = path.resolve(__dirname, '../..');
Object.assign(process.env, require(path.join(root, 'api/node_modules/dotenv')).parse(fs.readFileSync(path.join(root, 'api/.env'))));
process.env.TS_NODE_PROJECT = path.join(root, 'api/tsconfig.json');
require(path.join(root, 'api/node_modules/ts-node/register'));
require(path.join(root, 'api/node_modules/reflect-metadata'));
const { NestFactory } = require(path.join(root, 'api/node_modules/@nestjs/core')), { AppModule } = require(path.join(root, 'api/src/app.module')), { KnexService } = require(path.join(root, 'api/src/db/knex.service')), { NiaService } = require(path.join(root, 'api/src/modules/nia/nia.service')), { NiaActions } = require(path.join(root, 'api/src/modules/nia/nia.actions')), { AiGateway } = require(path.join(root, 'api/src/modules/nia/ai.provider'));
require('./check-nia-coverage.cjs');
(async () => {
    const app = await NestFactory.create(AppModule, { logger: false });
    const connection = app.get(KnexService), db = connection.db;
    class Rollback extends Error {
    }
    try {
        await assert.rejects(db.transaction(async (trx) => {
            Object.defineProperty(connection, 'db', { configurable: true, value: trx });
            try {
                const admin = await trx('admin_user as u').join('admin_user_role as ur', 'ur.admin_user_id', 'u.id').join('admin_role as r', 'r.id', 'ur.admin_role_id').where({ 'r.code': 'super_admin', 'u.status': 'active' }).whereNull('u.deleted_at').first('u.id');
                assert.ok(admin, 'Cần một tài khoản Super Admin đang hoạt động trong cơ sở dữ liệu kiểm tra.');
                const pageId = randomUUID(), version = new Date(Date.now() - 60000).toISOString(), conversationId = randomUUID(), workflowId = randomUUID(), leaseId = randomUUID(), question = 'Rút gọn mô tả của trang này.';
                await trx('page_content').insert({ id: pageId, title: 'QA NIA', slug: 'qa-nia-' + pageId, content_type: 'page', content_html: '<p>Nội dung kiểm tra.</p>', excerpt: 'Mô tả cũ', review_status: 'approved', publish_status: 'published', updated_at: version });
                await trx('nia_conversation').insert({ id: conversationId, owner_id: admin.id, title: 'QA rollback' });
                await trx('nia_workflow').insert({ id: workflowId, conversation_id: conversationId, request_key: randomUUID(), question, status: 'running', lease_id: leaseId });
                const args = { id: pageId, expected_updated_at: version, title: null, excerpt: 'Mô tả đã rút gọn.', content_html: null, seo_title: null, seo_description: null, featured_image_file_id: null, seo_og_image_file_id: null, publish: false, request_quote: question };
                const result = await app.get(NiaActions).savePageContent(args, admin.id, conversationId, randomUUID(), { workflowId, leaseId, signal: new AbortController().signal });
                assert.equal(result.state, 'published');
                assert.equal((await trx('page_content').where({ id: pageId }).first()).publish_status, 'published');
                console.log('PASS: Super Admin edits preserve a published page without a second publish request');
                const receipts = await app.get(NiaService).detail(conversationId, admin.id);
                assert.equal(receipts.proposals[0].workflow_id, workflowId);
                const matchedBefore = await trx('page_content').where({ id: pageId }).first();
                const matching = await app.get(NiaActions).savePageContent({ ...args, expected_updated_at: matchedBefore.updated_at.toISOString() }, admin.id, conversationId, randomUUID(), { workflowId, leaseId, signal: new AbortController().signal });
                assert.equal(matching.no_changes_needed, true);
                assert.deepEqual(matching.changed_fields, []);
                assert.deepEqual(matching.already_matching_fields, ['excerpt']);
                assert.equal((await trx('page_content').where({ id: pageId }).first()).updated_at.getTime(), matchedBefore.updated_at.getTime());
                console.log('PASS: repeated requests confirm already matching content without changing the page version');
                await assert.rejects(app.get(NiaActions).savePageContent(args, admin.id, conversationId, randomUUID(), { workflowId, leaseId, signal: new AbortController().signal }), { code: 'PAGE_CONTENT_VERSION_CONFLICT' });
                await trx('nia_workflow').where({ id: workflowId }).update({ status: 'completed' });
                const service = app.get(NiaService), ai = app.get(AiGateway), chat = await service.create(admin.id, 'QA lookup');
                let calls = 0;
                ai.respond = async (request) => { calls++; assert.ok(request.tools.every(tool => !['prepare_action', 'action_apply', 'content_save', 'content_create_draft', 'media_apply_matches'].includes(tool.name))); return { calls: [{ name: 'content_save', call_id: randomUUID(), arguments: args }], result: null, usage: { input_tokens: 1, output_tokens: 1 } }; };
                const lookup = await service.send(chat.id, admin.id, 'Tra cứu thông tin trang', randomUUID(), { resource: 'content', id: pageId, read_only: true }, 'extended');
                assert.equal(lookup.status, 'failed');
                const flow = await trx('nia_workflow').where({ id: lookup.workflow_id }).first();
                assert.equal(flow.error_code, 'NIA_READ_ONLY');
                assert.equal((await trx('page_content').where({ id: pageId }).first()).excerpt, args.excerpt);
                assert.equal(calls, 1);
                console.log('PASS: lookup hides write tools and rejects an attempted write at execution');
                await assert.rejects(service.send(chat.id, admin.id, 'Tra cứu', randomUUID(), { read_only: 'true' }), { code: 'VALIDATION_ERROR' });
                await assert.rejects(service.send(chat.id, admin.id, 'Tra cứu', randomUUID(), { read_only: true }, 'extended', { workflow_id: workflowId, item_id: randomUUID(), answer: 'Gán ảnh' }), { code: 'NIA_READ_ONLY' });
                console.log('PASS: lookup validates its safety flag and rejects direct media replies');
                const role = randomUUID(), actor = randomUUID(), draftId = randomUUID(), draftConversation = randomUUID(), draftFlow = randomUUID(), draftLease = randomUUID();
                await trx('admin_role').insert({ id: role, code: 'qa_nia_' + role, name: 'QA writer', status: 'active' });
                const permissions = await trx('admin_permission').whereIn('code', ['ai.use', 'page_content.read', 'page_content.update']).select('id');
                await trx('admin_role_permission').insert(permissions.map(p => ({ admin_role_id: role, admin_permission_id: p.id })));
                await trx('admin_user').insert({ id: actor, email: actor + '@qa.invalid', display_name: 'QA writer', password_hash: 'not-a-login-hash', status: 'active' });
                await trx('admin_user_role').insert({ admin_user_id: actor, admin_role_id: role });
                await trx('page_content').insert({ id: draftId, title: 'QA draft', slug: 'qa-' + draftId, content_type: 'page', content_html: '<p>Nội dung.</p>', review_status: 'draft', publish_status: 'unpublished', updated_at: version });
                await trx('nia_conversation').insert({ id: draftConversation, owner_id: actor, title: 'QA review' });
                await trx('nia_workflow').insert({ id: draftFlow, conversation_id: draftConversation, request_key: randomUUID(), question, status: 'running', lease_id: draftLease });
                const pending = await app.get(NiaActions).savePageContent({ ...args, id: draftId, publish: true }, actor, draftConversation, randomUUID(), { workflowId: draftFlow, leaseId: draftLease, signal: new AbortController().signal });
                assert.equal(pending.state, 'pending_review');
                assert.equal((await trx('page_content').where({ id: draftId }).first()).publish_status, 'unpublished');
                console.log('PASS: ordinary writers still submit unpublished pages for review');
                const { PageContentService } = require(path.join(root, 'api/src/modules/page-content/page-content.service')), { NiaPolicy } = require(path.join(root, 'api/src/modules/nia/nia.policy')), { OperationsWork } = require(path.join(root, 'api/src/modules/operations/operationsWork'));
                const pages = app.get(PageContentService), policy = app.get(NiaPolicy), superUser = await policy.actor(admin.id), writer = await policy.actor(actor);
                assert.ok(pending.change_id);
                assert.equal((await trx('page_content').where({ id: draftId }).first()).excerpt, null);
                const matchingPage = await trx('page_content').where({ id: pageId }).first();
                const matchingWriter = await app.get(NiaActions).savePageContent({ ...args, expected_updated_at: matchingPage.updated_at.toISOString() }, actor, draftConversation, randomUUID(), { workflowId: draftFlow, leaseId: draftLease, signal: new AbortController().signal });
                assert.equal(matchingWriter.no_changes_needed, true);
                assert.ok(!matchingWriter.change_id);
                assert.equal((await trx('page_content_change').where({ page_content_id: pageId }).count('* as n').first()).n, '0');
                console.log('PASS: matching ordinary edits create no redundant review work; stale matching requests are still rejected');
                await assert.rejects(pages.reviewChange(draftId, pending.change_id, 'approve', undefined, writer), { code: 'AUTH_FORBIDDEN' });
                const adminWork = await app.get(OperationsWork).list(admin.id, { view: 'available', source: 'page_content' });
                assert.ok(adminWork.items.some(item => item.source_record_id === draftId));
                await pages.reviewChange(draftId, pending.change_id, 'approve', undefined, superUser);
                let approved = await trx('page_content').where({ id: draftId }).first();
                assert.equal(approved.excerpt, args.excerpt);
                assert.equal(approved.publish_status, 'published');
                await assert.rejects(pages.reviewChange(draftId, pending.change_id, 'approve', undefined, superUser), { code: 'PAGE_CHANGE_DECIDED' });
                console.log('PASS: ordinary writer queues a separate change; Super Admin sees work, approves and publishes exactly once');
                const original = await trx('page_content').where({ id: pageId }).first();
                const proposed = await app.get(NiaActions).savePageContent({ ...args, id: pageId, expected_updated_at: original.updated_at.toISOString(), excerpt: 'Chờ duyệt, chưa thay trang đang hiện', publish: false }, actor, draftConversation, randomUUID(), { workflowId: draftFlow, leaseId: draftLease, signal: new AbortController().signal });
                const unchanged = await trx('page_content').where({ id: pageId }).first();
                assert.equal(proposed.state, 'pending_review');
                assert.equal(unchanged.excerpt, original.excerpt);
                assert.equal(unchanged.publish_status, 'published');
                const pendingWork = await app.get(OperationsWork).list(admin.id, { view: 'available', source: 'page_content' });
                assert.ok(pendingWork.items.some(item => item.source_record_id === pageId));
                await assert.rejects(pages.reviewChange(pageId, proposed.change_id, 'reject', '', superUser), { code: 'VALIDATION_ERROR' });
                await pages.reviewChange(pageId, proposed.change_id, 'reject', 'Giữ nội dung hiện tại để kiểm tra', superUser);
                assert.equal((await trx('page_content').where({ id: pageId }).first()).excerpt, original.excerpt);
                console.log('PASS: published content remains public and unchanged while pending or rejected; rejection requires a reason');
                const current = await trx('page_content').where({ id: pageId }).first();
                const stale = await app.get(NiaActions).savePageContent({ ...args, id: pageId, expected_updated_at: current.updated_at.toISOString(), excerpt: 'Không được ghi đè bản mới' }, actor, draftConversation, randomUUID(), { workflowId: draftFlow, leaseId: draftLease, signal: new AbortController().signal });
                await pages.updatePageContent(pageId, { excerpt: 'Nội dung mới do Super Admin sửa', expected_updated_at: current.updated_at.toISOString() }, superUser);
                await assert.rejects(pages.reviewChange(pageId, stale.change_id, 'approve', undefined, superUser), { code: 'PAGE_CHANGE_STALE' });
                assert.equal((await trx('page_content').where({ id: pageId }).first()).excerpt, 'Nội dung mới do Super Admin sửa');
                console.log('PASS: stale approval is blocked without overwriting newer content');
                const legacyBefore = await trx('page_content').where({ id: pageId }).first();
                const legacy = await app.get(NiaActions).prepare(draftConversation, actor, { resource: 'content', target_id: pageId, operation: 'draft', value: '<p>Nội dung gửi duyệt từ đề xuất cũ.</p>' }, randomUUID());
                const legacyResult = await app.get(NiaActions).confirm(legacy.id, actor);
                assert.equal(legacyResult.result.state, 'pending_review');
                assert.ok(legacyResult.result.change_id);
                assert.equal((await trx('page_content').where({ id: pageId }).first()).content_html, legacyBefore.content_html);
                const replayLegacy = await app.get(NiaActions).confirm(legacy.id, actor);
                assert.equal(replayLegacy.result.change_id, legacyResult.result.change_id);
                const superLegacy = await app.get(NiaActions).prepare(conversationId, admin.id, { resource: 'content', target_id: pageId, operation: 'draft', value: '<p>Nội dung do Super Admin chỉnh.</p>' }, randomUUID());
                const superLegacyResult = await app.get(NiaActions).confirm(superLegacy.id, admin.id);
                assert.equal(superLegacyResult.result.state, 'published');
                assert.equal((await trx('page_content').where({ id: pageId }).first()).publish_status, 'published');
                console.log('PASS: legacy content proposals also queue ordinary edits and preserve publication for Super Admin; replay does not duplicate changes');
                const actions = app.get(NiaActions);
                const { NiaTools } = require(path.join(root, 'api/src/modules/nia/nia.tools'));
                const tools = app.get(NiaTools);
                const websitePermissions = await trx('admin_permission').whereIn('code',
                    ['menu.read','menu_item.update','banner.read','banner.update']).pluck('id');
                assert.equal(websitePermissions.length, 4);
                await trx('admin_role_permission').insert(websitePermissions.map(id => ({admin_role_id:role,admin_permission_id:id})));
                const imageId = randomUUID();
                await trx('file_metadata').insert({ id:imageId, original_filename:'banner.png', stored_path:imageId, file_size:1, mime_type:'image/png', storage_location:'local', purpose:'banner' });
                const menu = await trx('menu').where({status:'active'}).whereNull('deleted_at').first('id') ??
                    (await trx('menu').insert({name:'QA',position:'header',status:'active'}).returning('id'))[0];
                for (const resource of ['menu_item','banner']) {
                    const isMenu = resource === 'menu_item';
                    const id = randomUUID(), title = 'QA ' + resource, value = 'Tên mới ' + resource;
                    const initial = isMenu ? {menu_id:menu.id,link_type:'internal',link_target:'/tin-tuc'} :
                        {position:'hero',image_file_id:imageId,link_type:'none'};
                    await trx(resource).insert({id,title,status:'active',...initial});
                    const spec = {resource,target_id:id,operation:'title',value};
                    await assert.rejects(actions.prepare(draftConversation,actor,spec,randomUUID(),draftFlow),{code:'AUTH_FORBIDDEN'});
                    const flowId = randomUUID(), guard = {workflowId:flowId,leaseId:randomUUID(),signal:new AbortController().signal};
                    await trx('nia_workflow').insert({id:flowId,conversation_id:conversationId,request_key:randomUUID(),question:'Chỉ kiểm tra',status:'running',lease_id:guard.leaseId});
                    const prepare = () => actions.prepare(conversationId,admin.id,spec,randomUUID(),flowId);
                    await assert.rejects(prepare(),{code:'NIA_STALE_PROPOSAL'});
                    const read = await tools.execute(isMenu?'content_menu_items':'content_banners',{q:title},admin.id,conversationId);
                    assert.equal(read.data.items[0].id,id);
                    await trx('nia_tool_execution').insert({workflow_id:flowId,tool_name:read.tool_name,arguments:read.arguments,required_permissions:JSON.stringify(read.required_permissions),output:read,status:'completed'});
                    const pendingEdit = await prepare();
                    await assert.rejects(actions.executeRequested(pendingEdit.id,admin.id,conversationId,guard),{code:'NIA_CONFIRM_TEXT'});
                    assert.equal((await trx(resource).where({id}).first()).title,title);
                    const staleEdit = await prepare();
                    const request = (isMenu?'Đổi tên mục menu ':'Đổi tiêu đề banner ') + title + ' thành ' + value;
                    await trx('nia_workflow').where({id:flowId}).update({question:request + ' có hợp lý không?'});
                    await assert.rejects(actions.executeRequested(pendingEdit.id,admin.id,conversationId,guard),{code:'NIA_CONFIRM_TEXT'});
                    await trx('nia_workflow').where({id:flowId}).update({question:request});
                    const receipt = await actions.executeRequested(pendingEdit.id,admin.id,conversationId,guard);
                    assert.equal(receipt.state,'applied');
                    assert.deepEqual(await trx(resource).where({id}).first('title',...Object.keys(initial)),{title:value,...initial});
                    await assert.rejects(actions.confirm(staleEdit.id,admin.id),{code:'NIA_STALE_PROPOSAL'});
                    await assert.rejects(prepare(),{code:'NIA_STALE_PROPOSAL'});
                    await trx('nia_workflow').where({id:flowId}).update({status:'completed'});
                    console.log('PASS: ' + resource + ' requires a fresh read and explicit edit, preserves links and images and rejects stale changes');
                }
                await trx('admin_role_permission').where({admin_role_id:role}).whereIn('admin_permission_id',websitePermissions).delete();
                // Draft galleries need review for ordinary NIA writers, even before first publication.
                const { ProductRevisionService } = require(path.join(root, 'api/src/modules/product-group/productRevision.service'));
                const galleries = new ProductRevisionService(connection);
                const mediaPermissions = await trx('admin_permission').whereIn('code',
                    ['product_group.read', 'product_group.update', 'product_variant.read', 'file.read']).select('id');
                await trx('admin_role_permission').insert(mediaPermissions.map(p => ({ admin_role_id: role, admin_permission_id: p.id }))).onConflict().ignore();
                const categoryId = randomUUID(), groupId = randomUUID(), batchId = randomUUID(), itemId = randomUUID(), photoId = randomUUID();
                const parentId = randomUUID();
                await trx('product_category').insert({ id: parentId, name: 'QA', slug: parentId });
                await trx('product_category').insert({ id: categoryId, parent_id: parentId, name: 'Phụ kiện', slug: categoryId });
                await trx('product_group').insert({ id: groupId, name: 'Co nối', slug: groupId, category_id: categoryId, model_code: 'QA-20', publish_status: 'unpublished' });
                await trx('file_metadata').insert({ id: photoId, original_filename: 'QA-20.png', stored_path: photoId, file_size: 1, mime_type: 'image/png', storage_location: 'local', purpose: 'product_image' });
                await trx('media_intake_batch').insert({ id: batchId, batch_name: 'QA ảnh', status: 'open' });
                await trx('media_intake_item').insert({ id: itemId, batch_id: batchId, file_id: photoId, source_path: 'QA-20.png', status: 'suggested' });
                const link = await actions.prepare(draftConversation, actor, {
                    resource: 'media', target_id: itemId, operation: 'link',
                    value: { batch_id: batchId, product_group_id: groupId, product_variant_id: null, kind: 'image' }
                }, randomUUID());
                const gallery = () => trx('product_image').where({ product_group_id: groupId, file_id: photoId }).whereNull('deleted_at');
                const { result: receipt } = await actions.confirm(link.id, actor);
                assert.equal(receipt.state, 'pending_review');
                assert.ok(receipt.revision_id);
                assert.equal((await actions.confirm(link.id, actor)).result.revision_id, receipt.revision_id);
                assert.equal((await gallery()).length, 0);
                const reviewQueue = await app.get(OperationsWork).list(admin.id, { view: 'available', source: 'product_revision' });
                assert.ok(reviewQueue.items.some(item => item.source_record_id === receipt.revision_id));
                await assert.rejects(galleries.decide(groupId, receipt.revision_id, actor, 'publish'), { code: 'AUTH_FORBIDDEN' });
                await galleries.decide(groupId, receipt.revision_id, admin.id, 'publish');
                assert.equal((await gallery()).length, 1);
                assert.equal((await trx('product_group').where({ id: groupId }).first()).publish_status, 'unpublished');
                const duplicateItem = randomUUID(), duplicateBatch = randomUUID();
                await trx('media_intake_batch').insert({ id: duplicateBatch, batch_name: 'QA trùng', status: 'open' });
                await trx('media_intake_item').insert({ id: duplicateItem, batch_id: duplicateBatch, file_id: photoId, source_path: 'QA-20.png', status: 'suggested' });
                const retryLink = await actions.prepare(conversationId, admin.id, {
                    resource: 'media', target_id: duplicateItem, operation: 'link',
                    value: { batch_id: duplicateBatch, product_group_id: groupId, product_variant_id: null, kind: 'image' }
                }, randomUUID());
                const duplicateReceipt = await actions.confirm(retryLink.id, admin.id);
                assert.equal(duplicateReceipt.result.duplicate, true);
                assert.equal((await gallery()).length, 1);
                console.log('PASS: draft gallery edits wait for approval, preserve publication and skip duplicate images');
                const mediaChat = await service.create(admin.id,'QA media recovery');
                const mediaResponses = [
                    {name:'tools_discover',arguments:{domains:['media']}},
                    {name:'media_prepare_link',arguments:{kind:'image',item_id:randomUUID(),batch_id:randomUUID(),product_group_id:'00000000-0000-0000-0000-000000000000',product_variant_id:null}}
                ];
                ai.respond = async ({input}) => {
                    const next = mediaResponses.shift();
                    const usage = {input_tokens:1,output_tokens:1};
                    if(next) return {calls:[{...next,call_id:randomUUID()}],result:null,usage};
                    assert.equal(JSON.parse(input.filter(row=>row.type==='function_call_output').at(-1).output).recoverable,true);
                    return {calls:[],result:{kind:'insufficient',answer:'Cần xác định model của ảnh.',source_ids:[]},usage};
                };
                const mediaAttempt = await service.send(mediaChat.id,admin.id,'Gán ảnh vào sản phẩm',randomUUID(),{},'extended');
                assert.equal(mediaAttempt.status,'partial');
                assert.equal((await actions.list(mediaChat.id,admin.id)).length,0);
                console.log('PASS: missing media identifiers allow a follow-up without creating a proposal');
                const quickRounds = process.env.NIA_TURN_MAX_ROUNDS;
                process.env.NIA_TURN_MAX_ROUNDS = '2';
                let progression = 0;
                ai.respond = async (request) => { progression++; const sources = request.input.filter(row => row.type === 'function_call_output').map(row => { try {
                    return JSON.parse(row.output);
                }
                catch {
                    return {};
                } }); return progression <= 2 ? { calls: [{ name: 'content_get_draft', call_id: randomUUID(), arguments: { id: pageId } }], result: null, usage: { input_tokens: 1, output_tokens: 1 } } : { calls: [], result: { kind: 'draft', answer: 'Đã đọc nội dung cần kiểm tra.', source_ids: sources.filter(row => row.evidence_id).slice(-1).map(row => row.evidence_id) }, usage: { input_tokens: 1, output_tokens: 1 } }; };
                try {
                    const quickChat = await service.create(admin.id, 'QA automatic task continuation');
                    const continued = await service.send(quickChat.id, admin.id, 'Đọc nội dung trang này', randomUUID(), { resource: 'content', id: pageId, read_only: true }, 'quick');
                    assert.equal(continued.status, 'completed');
                    assert.equal((await trx('nia_workflow').where({ id: continued.workflow_id }).first()).profile, 'extended');
                    assert.equal(progression, 3);
                    console.log('PASS: a short task with actual progress continues automatically under the extended task limits');
                }
                finally {
                    if (quickRounds === undefined)
                        delete process.env.NIA_TURN_MAX_ROUNDS;
                    else
                        process.env.NIA_TURN_MAX_ROUNDS = quickRounds;
                }
                const limitedRole = randomUUID(), limitedActor = randomUUID();
                await trx('admin_role').insert({ id: limitedRole, code: 'qa_limited_' + limitedRole, name: 'QA NIA only', status: 'active' });
                await trx('admin_user').insert({ id: limitedActor, email: limitedActor + '@qa.invalid', display_name: 'QA NIA only', password_hash: 'not-a-login-hash', status: 'active' });
                await trx('admin_user_role').insert({ admin_user_id: limitedActor, admin_role_id: limitedRole });
                const aiPermission = await trx('admin_permission').where({ code: 'ai.use' }).first('id');
                await trx('admin_role_permission').insert({ admin_role_id: limitedRole, admin_permission_id: aiPermission.id });
                ai.respond = async (request) => { assert.equal(request.requireToolCall, false); return { calls: [], result: { kind: 'insufficient', answer: 'Bạn chưa có quyền xem nguồn công việc.', source_ids: [] }, usage: { input_tokens: 1, output_tokens: 1 } }; };
                const limitedChat = await service.create(limitedActor, 'QA work scope');
                const restricted = await service.send(limitedChat.id, limitedActor, 'Kiểm tra toàn bộ công việc còn lại', randomUUID(), { read_only: true });
                assert.equal(restricted.status, 'partial');
                assert.equal((await trx('nia_workflow').where({ id: restricted.workflow_id }).first()).error_code, null);
                console.log('PASS: an account without work-source permissions receives an access explanation instead of a tool-call loop');
                ai.respond = async () => ({calls:[],result:{kind:'insufficient',answer:'Cần bổ sung thông tin.',next_step:`Mở bản ghi ${randomUUID()} để tiếp tục.`,source_ids:[]},usage:{input_tokens:1,output_tokens:1}});
                const unsafeChat=await service.create(admin.id,'QA next action sources');
                const unsafeReply=await service.send(unsafeChat.id,admin.id,'Kiểm tra trang này',randomUUID(),{resource:'content',id:pageId,read_only:true});
                assert.equal(unsafeReply.status,'paused');
                assert.equal((await trx('nia_workflow').where({id:unsafeReply.workflow_id}).first()).error_code,'NIA_UNVERIFIED_SOURCE');
                console.log('PASS: the next action cannot expose a fabricated record identifier');
                const updatePermission = await trx('admin_permission').where({ code: 'page_content.update' }).first('id');
                await trx('admin_role_permission').where({ admin_role_id: role, admin_permission_id: updatePermission.id }).delete();
                await assert.rejects(app.get(NiaActions).savePageContent({ ...args, id: draftId }, actor, draftConversation, randomUUID(), { workflowId: draftFlow, leaseId: draftLease, signal: new AbortController().signal }), { code: 'AUTH_FORBIDDEN' });
                console.log('PASS: a read-only or revoked writer cannot submit an edit');
                throw new Rollback();
            }
            finally {
                Reflect.deleteProperty(connection, 'db');
            }
        }), Rollback);
    }
    finally {
        await app.close();
        await db.destroy();
    }
})().catch(error => { console.error(error); process.exitCode = 1; });

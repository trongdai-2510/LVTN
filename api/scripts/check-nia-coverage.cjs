const assert = require('node:assert/strict'), path = require('node:path');
const root = path.resolve(__dirname, '../..');
process.env.TS_NODE_PROJECT = path.join(root, 'api/tsconfig.json');
require(path.join(root, 'api/node_modules/ts-node/register'));
const { workCoverageGaps, isWholeWorkContext } = require(path.join(root, 'api/src/modules/nia/nia.work-coverage'));
const { mediaCompletedReply, mediaMissingReply, finishedBatchSummary } = require(path.join(root, 'api/src/modules/nia/nia.work-coverage'));
const { mediaModelCodes, mediaLinkMatchesModel, hasCompetingMediaTarget } = require(path.join(root, 'api/src/modules/nia/nia.media-link'));
const { importedModelForVariant } = require(path.join(root, 'api/src/modules/nia/nia.media-sources'));
const { isDuplicateMedia } = require(path.join(root, 'admin/src/features/mediaAssistant/mediaAssistantTypes'));
const codes = mediaModelCodes('01_SC68N3016_SC68N3010.png', {});
assert.ok(codes.includes('SC68N3016') && codes.includes('SC68N3010'));
const matched = { groupId: '50A', variantId: 'SC68N/3050' };
assert.ok(hasCompetingMediaTarget({ original_filename: '01_SC68N3050_UNKNOWN123.png' }, matched));
assert.ok(hasCompetingMediaTarget({ original_filename: '01_SC68N3050.png', candidates: [{ ...matched, variantId: 'other' }] }, matched));
assert.ok(!hasCompetingMediaTarget({ original_filename: '01_SC68N3050.png', candidates: [matched] }, matched));
const link = (file, model) => mediaLinkMatchesModel({ before: { file: { original_filename: file }, group: { model_code: model } } });
assert.equal(link('01_SC68N3016.png', 'SC68N/3016'), true);
assert.equal(link('01_SC68N30160.png', 'SC68N/3016'), false);
assert.equal(link('01_SCU.webp', 'SCUE2'), false);
assert.equal(link('mat-truoc.png', 'SCUE'), false);
assert.equal(link('01_SCU_2.png', 'SCU'), false);
assert.equal(link('01_SCU_2.png', 'SCU2'), true);
const source = { model_code: 'SC68N/C3025', brand: 'Sino' };
const variant = { model_code: 'SC68N/3025', variant_name: 'MCB 25A SC68N/C3025', brand_name: 'SINO' };
const photo = { original_filename: '01_SC68NC3025.png' };
assert.equal(importedModelForVariant(photo, variant, [source]), source);
assert.equal(importedModelForVariant(photo, { ...variant, model_code: 'SC68N/3020' }, [source]), undefined);
assert.equal(importedModelForVariant(photo, variant, [{ ...source, brand: 'Other' }]), undefined);
const duplicate = { added: false, duplicate: true };
const applied = (...results) => isDuplicateMedia({ status: 'applied', applied_result: results });
assert.ok(applied(duplicate) && applied({ added: false }));
assert.ok(!applied() && !applied(duplicate, { added: true }) && !applied({ added: false, revision_id: 'pending' }));
const mediaAction = data => [{ tool_name: 'media_apply_matches', data: { batch_id: 'batch', processed_now: 4, duplicates: 2, ...data } }];
const needsCode = mediaAction({ needs_information: 3, missing_examples: [{ filename: 'mat-truoc.png' }] });
assert.equal(mediaCompletedReply(needsCode), null);
assert.match(mediaMissingReply(needsCode).answer, /2 tệp mới[\s\S]*2 tệp trùng[\s\S]*mat-truoc\.png/);
assert.equal(mediaCompletedReply(mediaAction({ failed_count: 1 })), null);
assert.equal(mediaCompletedReply(mediaAction({ remaining_eligible: 1 })), null);
assert.match(mediaCompletedReply(mediaAction({ needs_information: 0 })).answer, /2 tệp đã có sẵn/);
console.log('PASS: ambiguous filenames, exact models, import aliases, duplicates and incomplete batches');
const item = { id: 'request-1', source_module: 'quote', title: 'Yêu cầu cần kiểm tra' };
const list = { tool_name: 'operations_work', data: { items: [item], pagination: { page: 1, page_size: 20, total: 1 } } };
assert.ok(workCoverageGaps([list]).length, 'A work list is not proof that the quote was inspected');
assert.equal(workCoverageGaps([list, { tool_name: 'quote_items', arguments: { id: item.id }, data: {} }]).length, 0);
const revisionList = { tool_name: 'operations_work', data: { items: [{ id: 'revision-1', source_module: 'product_revision', title: 'Thay đổi sản phẩm' }], pagination: { page: 1, page_size: 20, total: 1 } } };
assert.equal(workCoverageGaps([revisionList, { tool_name: 'product_revisions', data: { revisions: [{ id: 'revision-1' }] } }]).length, 0, 'Revision coverage uses the actual NIA revisions payload');
assert.ok(workCoverageGaps([]).length, 'An unscoped all-work request must read the actual work list');
assert.equal(workCoverageGaps([{ tool_name: 'operations_overview', data: { counts: { open: 0 }, items: [] } }]).length, 0);
const media = { tool_name: 'operations_work', data: { items: [{ id: 'batch-1', source_module: 'media', title: 'Tệp' }], pagination: { page: 1, page_size: 20, total: 1 } } };
const detail = { tool_name: 'media_batch', data: { batch: { id: 'batch-1' }, scope: 'unfinished_items', counts: { unfinished: 10, suggested: 10 }, pagination: { page: 1, page_size: 20, total: 10 }, items: Array.from({ length: 10 }, (_, index) => ({ id: 'file-' + index })) } };
assert.equal(workCoverageGaps([media, detail], { readOnly: true }).length, 0, 'Checking must not require a write tool');
assert.ok(workCoverageGaps([media, detail]).length, 'An action request should process verified matches');
assert.ok(workCoverageGaps([media, { ...detail, data: { ...detail.data, pagination: { page: 1, page_size: 5, total: 10 }, items: detail.data.items.slice(0, 5) } }], { readOnly: true }).length, 'Reading one media page is not a complete inspection');
assert.equal(isWholeWorkContext({}, 'Làm hết công việc còn lại'), true);
assert.equal(isWholeWorkContext({ resource: 'media', id: 'batch-1' }, 'Làm hết các tệp còn lại'), false);
assert.equal(isWholeWorkContext({ resource: 'content', id: 'page-1' }, 'Kiểm tra toàn bộ nội dung'), false);
console.log('PASS: full work coverage, source details, read-only media, pagination and context scope');
const { parseAiResponse } = require(path.join(root, 'api/src/modules/nia/ai.provider'));
function response(next) { return { status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify({ kind: 'insufficient', answer: 'Chưa có nội dung nguồn.', source_ids: [], ...next }) }] }], usage: { input_tokens: 1, output_tokens: 1 } }; }
assert.equal(parseAiResponse(response({ next_step: 'Bạn gửi nội dung giới thiệu cần dùng cho trang này.' })).result.next_step, 'Bạn gửi nội dung giới thiệu cần dùng cho trang này.');
assert.ok(parseAiResponse(response({})).result);
assert.throws(() => parseAiResponse(response({ next_step: { command: 'unsafe' } })), { code: 'AI_MALFORMED' });
assert.throws(() => parseAiResponse(response({ next_step: 'a'.repeat(501) })), { code: 'AI_MALFORMED' });
console.log('PASS: the next action is bounded text; older responses remain readable');

const adminRequire = require('node:module').createRequire(path.join(root, 'admin/package.json'));
const { Schema } = adminRequire('@tiptap/pm/model');
const { isEditorDocumentUnchanged } = require(path.join(root, 'admin/src/components/rich-text-document'));
const schema = new Schema({ nodes: {
  doc: { content: 'block+' },
  paragraph: { group: 'block', content: 'text*', attrs: { textAlign: { default: null } } },
  text: {},
  orderedList: { group: 'block', content: 'listItem+' },
  listItem: { content: 'paragraph+' },
  table: { group: 'block', content: 'paragraph+' },
  image: { group: 'block', atom: true, attrs: { src: {} } }
} });
const node = (type, content, attrs) => schema.node(type, attrs, content);
const paragraph = (text) => node('paragraph', text ? [schema.text(text)] : []);
for (const block of [
  node('orderedList', [node('listItem', [paragraph('Bước một')])]),
  node('table', [paragraph('Thông số')]),
  node('image', undefined, { src: '/anh.png' })
]) {
  const saved = node('doc', [block]);
  assert.equal(isEditorDocumentUnchanged(saved, saved), true);
  assert.equal(isEditorDocumentUnchanged(node('doc', [block, paragraph()]), saved), true);
  assert.equal(isEditorDocumentUnchanged(node('doc', [block, paragraph(), paragraph()]), saved), false);
  assert.equal(isEditorDocumentUnchanged(node('doc', [block, paragraph('Nội dung mới')]), saved), false);
  assert.equal(isEditorDocumentUnchanged(node('doc', [block, node('paragraph', [], { textAlign: 'center' })]), saved), false);
}
const savedParagraph = node('doc', [paragraph('Đã lưu')]);
assert.equal(isEditorDocumentUnchanged(node('doc', [paragraph('Đã lưu'), paragraph()]), savedParagraph), false);
assert.equal(isEditorDocumentUnchanged(node('doc', [paragraph('Đã sửa')]), savedParagraph), false);
console.log('PASS: editor caret normalization does not hide real text, spacing or formatting changes');

const { makeTask, taskIsCurrent } = require(path.join(root, 'admin/src/features/mediaAssistant/mediaTask'));
const pdf = { id: 'pdf-1', source_path: 'huong-dan.pdf', mime_type: 'application/pdf', status: 'pending', candidates: [], local_analysis: null };
const pdfTask = makeTask(pdf, 'product-1', null, 'Sản phẩm đã chọn', 'Người dùng chọn đích gán');
assert.equal(pdfTask.attachment.kind, 'document');
assert.equal(pdfTask.attachment.product_variant_id, null, 'A product can receive a PDF without a variant');
assert.equal(taskIsCurrent(pdfTask, { items: [pdf] }), true);
assert.equal(taskIsCurrent(pdfTask, { items: [{ ...pdf, status: 'applied' }] }), false);
assert.equal(taskIsCurrent(pdfTask, { items: [{ ...pdf, local_analysis: { model: 'test', observed_codes: ['CODE-2'], visible_text: '', uncertainty: [] } }] }), false);
assert.equal(taskIsCurrent(pdfTask, { items: [] }), false);
console.log('PASS: PDF tasks target products directly and reject changed or missing file evidence');

const { proposalTurn, questionLabel, workForTurn, newerPageSave } = require(path.join(root, 'admin/src/features/nia/niaPresentation'));
const pageResult = { page_content_id: 'page-1', updated_at: '2026-12-20T14:00:00Z' };
const oldVersion = '2026-12-20T13:00:00Z';
assert.equal(newerPageSave(pageResult, 'page-1', oldVersion), true);
assert.equal(newerPageSave(pageResult, 'page-2', oldVersion), false);
assert.equal(newerPageSave(pageResult, 'page-1', pageResult.updated_at), false);
assert.equal(newerPageSave({ ...pageResult, state: 'pending_review' }, 'page-1', oldVersion), false);
assert.equal(newerPageSave({ ...pageResult, no_changes_needed: true }, 'page-1', oldVersion), false);
const saveTurn = { id: 'save', evidence: [{ tool_name: 'content_save', data: pageResult }] };
const lookupTurn = { id: 'lookup', evidence: [{ tool_name: 'product_search', data: {} }] };
const turns = [saveTurn, lookupTurn];
assert.equal(proposalTurn({ id: 'p', result: pageResult }, turns), 'save');
assert.equal(proposalTurn({ id: 'p', result: pageResult }, [lookupTurn]), undefined);
assert.equal(proposalTurn({ id: 'p', result: pageResult }, [...turns, { ...saveTurn, id: 'repeat' }]), undefined);
assert.equal(proposalTurn({ id: 'p', workflow_id: 'repeat', result: pageResult }, turns), 'repeat');
assert.equal(questionLabel('Tìm thông tin: Đèn MPE'), 'Đèn MPE');
console.log('PASS: a lookup never inherits a previous page receipt, even for ambiguous legacy saves');

const { askNiaForWork, workQuestionLabel, mediaAssignmentRequest, mediaReviewRequest } = require(path.join(root, 'admin/src/features/operations/workGuidance'));
const previousWindow = global.window;
const permissions = ['page_content.read', 'import.read', 'file.read', 'product_group.read', 'product_variant.read', 'service.read', 'project.read', 'contact.read', 'quote.read'];
try {
  const events = new EventTarget();
  global.window = events;
  let request;
  events.addEventListener('nia-work-request', event => { request = event.detail; });
  for (const source_module of ['page_content', 'media', 'product_revision', 'import', 'contact', 'quote', 'project', 'service']) {
    const item = { source_module, source_record_id: 'record-' + source_module, title: 'Thông tin thử nghiệm', route: '/work' };
    askNiaForWork(item);
    const { context, work, question } = request;
    const flow = { context, work_context: work, evidence: [], status: 'completed' };
    assert.equal(context.work_id, item.source_record_id);
    assert.equal(workForTurn(flow, permissions), work);
    assert.equal(workForTurn({ ...flow, work_context: null, status: 'running' }, permissions, work), work);
    assert.equal(workForTurn({ ...flow, context: { resource: 'dashboard' } }, permissions), null);
    assert.equal(workForTurn({ ...flow, context: { ...context, work_id: 'another' } }, permissions), null);
    assert.equal(workForTurn(flow, []), null);
    assert.equal(workForTurn({ ...flow, evidence: [{ required_permissions: ['revoked'] }] }, permissions), null);
    assert.ok(!question.includes(item.title));
    assert.ok(workQuestionLabel(question, work).includes(item.title));
    assert.equal(workQuestionLabel('Giữ nguyên câu tự nhập', work), 'Giữ nguyên câu tự nhập');
    if (source_module === 'media') {
      for (const action of [mediaAssignmentRequest, mediaReviewRequest]) assert.ok(workQuestionLabel(action, work).includes(item.title));
    }
    if (source_module === 'page_content') {
      assert.ok(workQuestionLabel('Rà soát nội dung này, kiểm tra phần còn thiếu và chuẩn bị thay đổi có nguồn rõ ràng.', work).includes(item.title));
    }
  }
} finally {
  if (previousWindow === undefined) delete global.window;
  else global.window = previousWindow;
}
console.log('PASS: NIA names the selected task across eight sources without relabeling free text or exposing unrelated records');

const { mediaBatchSource, requestedMediaFile } = require(path.join(root, 'api/src/modules/nia/nia.media-context'));
const savedFile = (name, ...results) => ({ id: name, original_filename: name, status: 'applied', applied_result: results });
const processedBatch = { batch: {id:'test-batch'}, items: [
  savedFile('first.png', { added: false }), savedFile('second.png', { duplicate: true }),
  savedFile('new.png', { added: false }, { added: true }),
  savedFile('approved.png', { revision_id: 'r1', review_status: 'published', added: false }),
  savedFile('pending.png', { revision_id: 'r2', review_status: 'pending_review' }),
  savedFile('unknown.png'), { status: 'skipped', original_filename: 'skip.png' }
] };
const summary = mediaBatchSource(processedBatch, null, 20, 1, 'unfinished');
assert.equal(summary.items.length, 0);
assert.equal(requestedMediaFile('Tệp mat-truoc.png là gán mới hay trùng?'), 'mat-truoc.png');
assert.equal(requestedMediaFile('So sánh a.png và b.webp'), undefined);
assert.equal(requestedMediaFile('Tổng kết lượt này.'), undefined);
assert.equal(summary.file_results.find(item=>item.filename==='first.png').outcome,'duplicate');
assert.equal(summary.file_results.find(item=>item.filename==='new.png').outcome,'added');
assert.match(finishedBatchSummary(summary,'test-batch'), /Gán mới 2 tệp, 2 tệp trùng/);
assert.doesNotMatch(finishedBatchSummary(summary,'test-batch'), /Không còn tệp cần xử lý/);
assert.equal(finishedBatchSummary(summary,'another'),null);
assert.equal(finishedBatchSummary({...summary, counts:{...summary.counts,unfinished:1}},'test-batch'),null);
assert.equal(finishedBatchSummary({...summary, counts:{...summary.counts,total:8}},'test-batch'),null);
const allDuplicates = mediaBatchSource({batch:processedBatch.batch,items:processedBatch.items.slice(0,2)}, null, 1, 1, 'unfinished');
assert.match(finishedBatchSummary(allDuplicates,'test-batch'), /Gán mới 0 tệp, 2 tệp trùng[\s\S]*first.png, second.png/);
assert.equal(summary.counts.total, 7);
assert.deepEqual(summary.outcomes, { added: 2, duplicates: 2, duplicate_filenames:['first.png','second.png'], needs_review:1, unknown:1 });
assert.equal(summary.outcomes.duplicates, processedBatch.items.filter(isDuplicateMedia).length);
assert.equal(mediaBatchSource(processedBatch, null, 1, 2, 'duplicates').items[0].original_filename,'second.png');
assert.equal(mediaBatchSource(processedBatch, null, 2, 1, 'all').pagination.next_page, 2);
assert.equal(mediaBatchSource(processedBatch, 'new.png', 20, 1, 'all').outcomes.duplicates,2);
assert.equal(mediaBatchSource(processedBatch).outcomes, undefined);
console.log('PASS: completed media batches distinguish new files, duplicates, revisions and skipped items across pages');

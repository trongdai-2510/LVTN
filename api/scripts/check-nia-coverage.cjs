const assert = require('node:assert/strict'), path = require('node:path');
const root = path.resolve(__dirname, '../..');
process.env.TS_NODE_PROJECT = path.join(root, 'api/tsconfig.json');
require(path.join(root, 'api/node_modules/ts-node/register'));
const { workCoverageGaps, isWholeWorkContext } = require(path.join(root, 'api/src/modules/nia/nia.work-coverage'));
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

const { proposalTurn, questionLabel } = require(path.join(root, 'admin/src/features/nia/niaPresentation'));
const pageResult = { page_content_id: 'page-1', updated_at: '2026-12-20T14:00:00Z' };
const saveTurn = { id: 'save', evidence: [{ tool_name: 'content_save', data: pageResult }] };
const lookupTurn = { id: 'lookup', evidence: [{ tool_name: 'product_search', data: {} }] };
const turns = [saveTurn, lookupTurn];
assert.equal(proposalTurn({ id: 'p', result: pageResult }, turns), 'save');
assert.equal(proposalTurn({ id: 'p', result: pageResult }, [lookupTurn]), undefined);
assert.equal(proposalTurn({ id: 'p', result: pageResult }, [...turns, { ...saveTurn, id: 'repeat' }]), undefined);
assert.equal(proposalTurn({ id: 'p', workflow_id: 'repeat', result: pageResult }, turns), 'repeat');
assert.equal(questionLabel('Tìm thông tin: Đèn MPE'), 'Đèn MPE');
console.log('PASS: a lookup never inherits a previous page receipt, even for ambiguous legacy saves');

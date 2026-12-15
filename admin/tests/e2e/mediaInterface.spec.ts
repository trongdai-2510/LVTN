import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';
import type { MediaBatchDetail, MediaItem } from '../../src/features/mediaAssistant/mediaAssistantTypes';

const root = '/song-thanh/media-batches';
const batchId = '91000000-0000-4000-8000-000000000001';
const productId = '92000000-0000-4000-8000-000000000001';
const importId = '93000000-0000-4000-8000-000000000001';
const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="200"><rect x="80" y="30" width="160" height="140" rx="12" fill="#1d557a"/><path d="M125 30v-20m70 20v-20" stroke="#6b8598" stroke-width="12"/></svg>';
const permissions = ['product_group.read', 'product_variant.read', 'product_group.update', 'file.read', 'file.create', 'technical_document.create', 'import.read', 'ai.use'];
const nativePdfViewer = process.env.QA_NATIVE_PDF_VIEWER === '1';
test.use({ headless: !nativePdfViewer, launchOptions: nativePdfViewer ? { args: ['--window-position=-32000,-32000'] } : {} });
function item(index: number, status: MediaItem['status'] = 'suggested'): MediaItem {
  return { id: `94000000-0000-4000-8000-${String(index).padStart(12, '0')}`, file_id: `95000000-0000-4000-8000-${String(index).padStart(12, '0')}`, original_filename: `thiet-bi-${index}.png`, source_path: `thiet-bi-${index}.png`, mime_type: 'image/png', status,
    candidates: [{ groupId: productId, variantId: '96000000-0000-4000-8000-000000000001', groupName: 'Ổ cắm máy tính', variantName: 'S18CC31RJ5E', evidence: [{ source: 'filename', field: 'modelCode', value: 'S18CC31RJ5E' }] }],
    decision: status === 'confirmed' ? { mode: 'attach', attachments: [{ kind: 'image', product_group_id: productId, product_variant_id: null }] } : null,
    applied_result: null, error_message: null, local_analysis: null };
}
async function fixture(page: Page, options: { items?: MediaItem[]; superAdmin?: boolean; reader?: boolean; historyOffline?: boolean; uploadFails?: boolean; running?: boolean } = {}) {
  const detail: MediaBatchDetail = { batch: { id: batchId, batch_name: 'Ảnh thiết bị tháng 12', import_batch_id: null, status: 'open', created_at: '2026-12-07T01:00:00Z' }, items: options.items ?? [] };
  const calls: { method: string; path: string; body: Record<string, unknown> }[] = [], unexpected: string[] = [];
  let jobs: { id: string; item_id: string; status: string; attempt: number; error_code: string | null }[] = options.running ? detail.items.map((entry, index) => ({ id: `job-${index}`, item_id: entry.id, status: 'running', attempt: 1, error_code: null })) : [];
  let jobOffline = false, publishFails = false, historyOffline = options.historyOffline ?? false;
  let created = false;
  const access = options.reader ? permissions.filter(code => !['product_group.update', 'technical_document.create', 'file.create'].includes(code)) : permissions;
  const roles = options.superAdmin ? ['super_admin'] : ['editor'];
  const user = { id: 'media-interface', display_name: 'Nhân viên Song Thành', email: 'media@example.invalid', status: 'active' };
  await page.addInitScript(session => sessionStorage.setItem('song-thanh-admin-auth', JSON.stringify(session)), { user, roles, permissions: access, accessToken: 'fixture', refreshToken: 'fixture-refresh' });
  await page.route('**/*', async route => {
    const request = route.request(), url = new URL(request.url());
    if (!['http:', 'https:'].includes(url.protocol)) return route.continue();
    if (url.origin === 'http://localhost:3001' && !url.pathname.startsWith('/api/')) return route.continue();
    const pathname = url.pathname.replace(/^\/api/, ''), method = request.method();
    const body = request.headers()['content-type']?.includes('application/json') ? request.postDataJSON() ?? {} : {};
    calls.push({ method, path: pathname, body });
    const json = (data: unknown) => route.fulfill({ json: { ok: true, data } });
    const offline = (message: string) => route.fulfill({ status: 503, json: { ok: false, error: { code: 'FIXTURE_OFFLINE', message } } });
    if (pathname === '/song-thanh/operations/overview') return json({counts:{mine:0,available:0,blocked:0,due:0,open:0},capabilities:['media'],as_of:new Date().toISOString(),attention:[]});
    if (pathname === '/auth/me') return json({ user, roles, permissions: access });
    if (pathname === '/public/site-shell') return json({});
    if (pathname === '/song-thanh/nia/health') return json({ provider: 'mock', live_requests_enabled: false });
    if (pathname === '/song-thanh/nia/conversations') return json(method === 'POST' ? { id: importId, title: 'Ảnh đang xử lý' } : { items: [] });
    if (pathname === `/song-thanh/nia/conversations/${importId}`) return json({ conversation: { id: importId, title: 'Ảnh đang xử lý' }, workflows: [], proposals: [] });
    if (pathname === `/song-thanh/nia/conversations/${importId}/messages`) return json({ status: 'completed' });
    if (pathname === '/song-thanh/product-groups') return json({ items: [{ id: '92000000-0000-4000-8000-000000000002', name: 'Bộ nguồn 24V' }] });
    if (/\/files\/[^/]+\/preview$/.test(pathname)) return route.fulfill({ contentType: 'image/svg+xml', body: svg });
    if (pathname === '/song-thanh/files/upload' && method === 'POST') {
      if (options.uploadFails) return offline('Không tải được ảnh.');
      return json({ file: { id: item(detail.items.length + 1).file_id } });
    }
    if (pathname === `${root}/ai/status`) return json({ available: true, busy: false, model: 'fixture', locality: 'mock' });
    if (pathname === root) {
      if (method === 'GET') return historyOffline ? offline('Lịch sử tạm gián đoạn.') : json({ items: detail.items.length ? [{ ...detail.batch, item_count: detail.items.length }] : [] });
      if (method === 'POST') { created = true; detail.batch.import_batch_id = body.import_batch_id ?? null; return json(detail); }
    }
    if (pathname === `${root}/${batchId}`) return json(detail);
    if (pathname === `${root}/${batchId}/items` && method === 'POST') {
      const added = item(detail.items.length + 1, 'pending'); added.original_filename = String(body.source_path); added.source_path = String(body.source_path); detail.items.push(added); return json({ item: { id: added.id } });
    }
    if (pathname === `${root}/${batchId}/analyze` && method === 'POST') { detail.items.forEach(entry => { if (entry.status === 'pending') entry.status = 'suggested'; }); return json({ ...detail, analyzed: detail.items.length }); }
    if (pathname === `${root}/${batchId}/analysis-jobs`) return jobOffline ? offline('Chưa đọc được tiến trình AI.') : json({ items: jobs });
    if (pathname.endsWith('/analysis-jobs') && method === 'POST') { jobs.unshift({ id: `job-${jobs.length + 1}`, item_id: pathname.split('/').at(-2)!, status: 'running', attempt: 1, error_code: null }); return json({}); }
    if (pathname.endsWith('/confirm') && method === 'POST') {
      const selected = detail.items.find(entry => entry.id === pathname.split('/').at(-2))!;
      selected.decision = body.decision; selected.status = body.decision.mode === 'skip' ? 'skipped' : 'confirmed'; return json(detail);
    }
    if (pathname.endsWith('/apply') && method === 'POST') {
      if (!Array.isArray(body.item_ids) || !body.item_ids.length) { unexpected.push('unscoped apply'); return route.abort(); }
      let pending = 0;
      detail.items.filter(entry => body.item_ids.includes(entry.id) && entry.status === 'confirmed').forEach(entry => {
        entry.status = 'applied'; pending++;
        entry.applied_result = [{ kind: 'image', product_group_id: productId, product_variant_id: null, record_id: entry.id, revision_id: `revision-${entry.id}`, review_status: 'pending_review', added: true }];
      });
      return json({ ...detail, applied: 0, pending_review: pending, errors: [] });
    }
    if (/\/revisions\/[^/]+\/decision$/.test(pathname) && method === 'POST') {
      if (publishFails) return route.fulfill({ status: 409, json: { ok: false, error: { code: 'SOURCE_CHANGED', message: 'Nguồn đã đổi. Ảnh đã lưu nhưng chưa công bố được.' } } });
      const revisionId = pathname.split('/').at(-2);
      detail.items.forEach(entry => entry.applied_result?.forEach(result => { if (result.revision_id === revisionId) result.review_status = 'published'; })); return json({});
    }
    if (pathname.endsWith('/analysis-history')) return json({ items: [{ id: 'history-1', analysis: { description: 'Đã đọc mã S18CC31RJ5E', uncertainty: '' } }] });
    if (method !== 'GET') { unexpected.push(`${method} ${pathname}`); return route.abort(); }
    return json({ items: [], unread_count: 0, total: 0, next_cursor: null, pagination: { total: 0, page: 1, page_size: 20 } });
  });
  return { detail, calls, unexpected, created: () => created, historyOnline: () => { historyOffline = false; }, jobsOffline: (value: boolean) => { jobOffline = value; }, publishFails: () => { publishFails = true; }, completeJob: () => { jobs = jobs.map(job => ({ ...job, status: 'completed' })); } };
}

function smallPdf() {
  const stream = 'BT /F1 18 Tf 30 180 Td (Song Thanh PDF preview) Tj ET';
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>', '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 240] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>', '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>', `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`];
  let content = '%PDF-1.4\n'; const offsets = [0];
  for (const [index, object] of objects.entries()) { offsets.push(Buffer.byteLength(content)); content += `${index + 1} 0 obj\n${object}\nendobj\n`; }
  const start = Buffer.byteLength(content);
  content += `xref\n0 6\n0000000000 65535 f \n${offsets.slice(1).map(offset => String(offset).padStart(10, '0') + ' 00000 n ').join('\n')}\ntrailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${start}\n%%EOF`;
  return Buffer.from(content);
}

async function openFile(page:Page,name:string){await page.getByRole('button',{name:'Kiểm tra từng tệp',exact:true}).click();await page.getByRole('button',{name:'Tất cả',exact:true}).click();await page.getByRole('complementary',{name:'Danh sách tệp trong đợt'}).getByRole('button').filter({hasText:name}).click();await expect(page.locator('[data-media-item]')).toBeVisible();}
const plan=(page:Page)=>page.getByRole('region',{name:'Kiểm tra và gán tệp',exact:true});

test('file review opens the exact deep-linked file, keeps unsaved destinations and selects a model within the chosen product',async({page})=>{
 const files=[item(1,'unmatched'),item(2,'unmatched')];files.forEach(file=>file.candidates=[]);
 const f=await fixture(page,{items:files});const chosen='92000000-0000-4000-8000-000000000002';
 await page.route('**/song-thanh/product-variants?**',route=>route.fulfill({json:{ok:true,data:{items:[{id:'96000000-0000-4000-8000-000000000004',product_group_id:chosen,model_code:'PS-24',variant_name:'Bộ nguồn 24 V'},{id:'96000000-0000-4000-8000-000000000005',product_group_id:productId,model_code:'WRONG',variant_name:'Khác sản phẩm'}]}}}));
 await page.goto(`/admin/media?batch_id=${batchId}&item_id=${files[1].id}`);
 const review=page.getByRole('region',{name:'Kiểm tra từng tệp',exact:true});
 await expect(review.getByRole('heading',{name:'thiet-bi-2.png',exact:true})).toBeVisible();
 await review.getByLabel('Chọn sản phẩm nhận tệp',{exact:true}).fill('Bộ nguồn');await review.getByRole('button',{name:'Chọn Bộ nguồn 24V',exact:true}).click();
 await review.getByRole('button',{name:'Chọn model cụ thể',exact:true}).click();await expect(review.getByRole('button',{name:'PS-24 Bộ nguồn 24 V',exact:true})).toBeVisible();await expect(review.getByRole('button',{name:/WRONG/})).toHaveCount(0);await review.getByRole('button',{name:'PS-24 Bộ nguồn 24 V',exact:true}).click();
 await review.getByRole('button',{name:'Tệp trước',exact:true}).click();await review.getByRole('button',{name:'Tệp tiếp theo',exact:true}).click();await expect(review).toContainText('Bộ nguồn 24V · PS-24');expect(f.calls.filter(call=>call.method==='POST')).toEqual([]);
 await review.getByRole('button',{name:'Lưu ảnh vào sản phẩm',exact:true}).click();
 await expect.poll(()=>f.calls.filter(call=>call.path.endsWith('/apply')).length).toBe(1);
 const decision=f.calls.find(call=>call.path.endsWith('/confirm'))!.body.decision as {attachments:{product_group_id:string;product_variant_id:string}[]};expect(decision.attachments[0]).toMatchObject({product_group_id:chosen,product_variant_id:'96000000-0000-4000-8000-000000000004'});expect(f.detail.items[0].status).toBe('unmatched');expect(f.unexpected).toEqual([]);
});

test('PDF review exposes its document type and a failed save keeps the exact file and destination ready to retry',async({page})=>{
 const pdf=item(1);pdf.mime_type='application/pdf';pdf.original_filename='huong-dan.pdf';pdf.source_path=pdf.original_filename;
 const f=await fixture(page,{items:[pdf,item(2)]});
 await page.route(`**/media-batches/${batchId}/apply`,route=>route.fulfill({status:409,json:{ok:false,error:{code:'SOURCE_CHANGED',message:'Sản phẩm đã thay đổi. Kiểm tra lại trước khi lưu.'}}}));
 await page.goto(`/admin/media?batch_id=${batchId}`);const review=page.getByRole('region',{name:'Kiểm tra từng tệp',exact:true});
 await expect(review.getByLabel('Loại tài liệu',{exact:true})).toHaveValue('manual');await review.getByLabel('Loại tài liệu',{exact:true}).selectOption('datasheet');
 await expect(review).toContainText('Lưu tài liệu vào sản phẩm ở chế độ riêng tư.');
 await review.getByRole('button',{name:'Lưu tài liệu vào sản phẩm',exact:true}).click();await expect(review.getByRole('alert')).toContainText('Sản phẩm đã thay đổi');
 await expect(review.getByRole('heading',{name:'huong-dan.pdf',exact:true})).toBeVisible();await expect(review.getByLabel('Loại tài liệu',{exact:true})).toHaveValue('datasheet');expect(f.detail.items[1].status).toBe('suggested');expect(f.calls.filter(call=>call.path.endsWith('/decision'))).toEqual([]);
});

test('file review stays usable on desktop and phone without nested selection dialogs',async({page})=>{
 const missing=item(3,'unmatched');missing.candidates=[];const f=await fixture(page,{items:[item(1),item(2),missing],superAdmin:true});
 const errors:string[]=[];page.on('pageerror',cause=>errors.push(cause.message));await page.goto(`/admin/media?batch_id=${batchId}`);
 const review=page.getByRole('region',{name:'Kiểm tra từng tệp',exact:true});await expect(review.getByRole('heading',{name:'thiet-bi-1.png',exact:true})).toBeVisible();
 const artifacts=path.resolve(__dirname,'../../tmp/qa-artifacts/interface-previews');await mkdir(artifacts,{recursive:true});
 for(const width of [1440,390,320]){await page.setViewportSize({width,height:900});expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);await expect(review.getByRole('button',{name:'Lưu ảnh vào sản phẩm',exact:true})).toBeVisible();if(width!==320)await page.screenshot({path:path.join(artifacts,`media-file-review-${width}.png`),fullPage:true});}
 expect((await new AxeBuilder({page}).withTags(['wcag2a','wcag2aa','wcag21aa']).analyze()).violations).toEqual([]);expect(errors).toEqual([]);expect(f.calls.filter(call=>call.method==='POST')).toEqual([]);
});

test('a client-side link to another batch replaces the old files and opens the requested file in review mode',async({page})=>{
 await fixture(page,{items:[item(1)]});const secondId='91000000-0000-4000-8000-000000000002',next=item(9,'unmatched');next.candidates=[];next.original_filename='dot-khac.webp';
 await page.route(`**/media-batches/${secondId}`,route=>route.fulfill({json:{ok:true,data:{batch:{id:secondId,batch_name:'Đợt khác',status:'open',created_at:'2026-12-15T03:00:00Z'},items:[next]}}}));
 await page.goto(`/admin/media?batch_id=${batchId}&view=groups`);await expect(plan(page)).toBeVisible();
 await page.evaluate(url=>window.history.pushState(null,'',url),`/admin/media?batch_id=${secondId}&item_id=${next.id}`);
 const review=page.getByRole('region',{name:'Kiểm tra từng tệp',exact:true});await expect(review.getByRole('heading',{name:'dot-khac.webp',exact:true})).toBeVisible();await expect(review).not.toContainText('thiet-bi-1.png');await expect(page.getByRole('heading',{name:'Đợt khác',exact:true})).toBeVisible();
});

test('upload immediately creates a visible plan, and editing one file preserves other confirmations',async({page})=>{
 const f=await fixture(page,{items:[item(1),item(2,'confirmed')]});
 await page.goto(`/admin/media?batch_id=${batchId}&view=groups`);
 await page.getByLabel('Chọn ảnh hoặc PDF',{exact:true}).setInputFiles({name:'S18CC31RJ5E.png',mimeType:'image/png',buffer:Buffer.from(svg)});
 await expect(plan(page).getByRole('button',{name:'Xem và sửa S18CC31RJ5E.png'})).toBeVisible();
 expect(f.calls.filter(c=>c.method==='POST'&&/analysis-jobs/.test(c.path))).toEqual([]);
 await openFile(page,'S18CC31RJ5E.png');
 await page.getByRole('button',{name:'Lưu ảnh vào sản phẩm',exact:true}).click();
 await expect(page.getByRole('dialog',{name:'Kiểm tra tệp: S18CC31RJ5E.png'})).toHaveCount(0);
 expect(f.calls.filter(c=>c.path.endsWith('/apply')).map(c=>c.body)).toEqual([{item_ids:[item(3).id]}]);
 expect(f.detail.items[1].status).toBe('confirmed');expect(f.calls.filter(c=>c.path.endsWith('/decision'))).toEqual([]);expect(f.unexpected).toEqual([]);
});

test('the batch plan automatically includes safe matches, excludes conflicts, and publishes only on one explicit click',async({page})=>{
 const conflict=item(3);conflict.local_analysis={model:'fixture',observed_codes:['OTHER'],visible_text:[],description:'',uncertainty:'',analyzed_pages:1};
 const f=await fixture(page,{items:[item(1),item(2),conflict],superAdmin:true});await page.goto(`/admin/media?batch_id=${batchId}&view=groups`);
 const group=page.getByRole('region',{name:'Gán vào Ổ cắm máy tính',exact:true});await expect(group.getByRole('listitem')).toHaveCount(2);
 await expect(plan(page).getByRole('checkbox')).toHaveCount(0);await expect(page.getByRole('region',{name:'Chọn sản phẩm cho tệp chưa nhận ra'})).toContainText('thiet-bi-3.png');
 expect(f.calls.filter(c=>c.method==='POST')).toEqual([]);
 await plan(page).getByRole('button',{name:'Thêm 2 tệp và công bố ảnh',exact:true}).click();
 await expect.poll(()=>f.detail.items.slice(0,2).every(i=>i.applied_result?.[0].review_status==='published')).toBe(true);
 expect(f.calls.filter(c=>/confirm|apply|decision$/.test(c.path)&&c.method==='POST').map(c=>c.path.split('/').at(-1))).toEqual(['confirm','apply','decision','confirm','apply','decision']);
 expect(f.detail.items[2].status).toBe('suggested');expect(f.unexpected).toEqual([]);
});

test('one product choice assigns an entire unmatched folder without selecting files individually',async({page})=>{
 const files=[item(1,'unmatched'),item(2,'unmatched'),item(3,'unmatched')];files.forEach(i=>{i.candidates=[];i.source_path=`Bo nguon/${i.original_filename}`;});
 const f=await fixture(page,{items:files});await page.goto(`/admin/media?batch_id=${batchId}&view=groups`);
 await page.getByRole('searchbox',{name:'Chọn một sản phẩm cho 3 tệp',exact:true}).fill('Bộ nguồn');await page.getByRole('button',{name:'Bộ nguồn 24V Chọn cho 3 tệp',exact:true}).click();
 await expect(page.getByRole('region',{name:'Gán vào Bộ nguồn 24V'}).getByRole('listitem')).toHaveCount(3);
 expect(f.calls.filter(c=>c.method==='POST')).toEqual([]);
 await plan(page).getByRole('button',{name:'Thêm 3 tệp vào sản phẩm',exact:true}).click();
 await expect.poll(()=>f.calls.filter(c=>c.path.endsWith('/apply')).length).toBe(3);
 const decisions=f.calls.filter(c=>c.path.endsWith('/confirm')).map(c=>c.body.decision as {attachments:{product_group_id:string}[]});
 expect(decisions.every(d=>d.attachments.length===1&&d.attachments[0].product_group_id==='92000000-0000-4000-8000-000000000002')).toBe(true);
 expect(f.unexpected).toEqual([]);
});

test('changing the destination for a matched group replaces every destination with one choice',async({page})=>{
 const f=await fixture(page,{items:[item(1),item(2)]});await page.goto(`/admin/media?batch_id=${batchId}&view=groups`);
 await page.getByText('Đổi sản phẩm cho cả nhóm',{exact:true}).click();await page.getByRole('searchbox',{name:'Chọn một sản phẩm cho 2 tệp'}).fill('Bộ nguồn');await page.getByRole('button',{name:'Bộ nguồn 24V Chọn cho 2 tệp'}).click();
 await plan(page).getByRole('button',{name:'Thêm 2 tệp vào sản phẩm',exact:true}).click();
 await expect.poll(()=>f.calls.filter(c=>c.path.endsWith('/confirm')).length).toBe(2);
 for(const call of f.calls.filter(c=>c.path.endsWith('/confirm'))){expect((call.body.decision as {attachments:{product_group_id:string}[]}).attachments.map(a=>a.product_group_id)).toEqual(['92000000-0000-4000-8000-000000000002']);}
});

test('changing one product in the detail editor replaces the old target',async({page})=>{
 const f=await fixture(page,{items:[item(1)]});await page.goto(`/admin/media?batch_id=${batchId}&view=groups`);await openFile(page,'thiet-bi-1.png');
 await page.getByRole('button',{name:'Đổi sản phẩm'}).click();await page.getByLabel('Tìm sản phẩm khác',{exact:true}).fill('Bộ nguồn');await page.getByRole('button',{name:'Chọn Bộ nguồn 24V',exact:true}).click();await page.getByRole('button',{name:'Lưu ảnh vào sản phẩm',exact:true}).click();
 await expect.poll(()=>f.calls.filter(c=>c.path.endsWith('/confirm')).length).toBe(1);expect((f.calls.find(c=>c.path.endsWith('/confirm'))!.body.decision as {attachments:{product_group_id:string}[]}).attachments.map(a=>a.product_group_id)).toEqual(['92000000-0000-4000-8000-000000000002']);
});

test('saved confirmations remain separately scoped, and a publish conflict keeps its saved revision recoverable',async({page})=>{
 const f=await fixture(page,{items:[item(1,'confirmed'),item(2,'confirmed'),item(3)],superAdmin:true});f.publishFails();await page.goto(`/admin/media?batch_id=${batchId}&view=groups`);
 await page.getByRole('button',{name:'Gán 2 tệp và công bố ảnh',exact:true}).click();await expect(page.getByRole('alert').filter({hasText:'Nguồn đã đổi'})).toBeVisible();
 expect(f.calls.filter(c=>c.path.endsWith('/apply')).map(c=>c.body)).toEqual([{item_ids:[item(1).id,item(2).id]}]);expect(f.detail.items[2].status).toBe('suggested');
 await plan(page).getByRole('button',{name:'Đã xử lý 2',exact:true}).click();await page.getByRole('button',{name:'Xem kết quả',exact:true}).first().click();await expect(page.getByRole('link',{name:'Xem bản sửa tại sản phẩm',exact:true})).toBeVisible();
});

test('stale suggestions stop the batch before any file is written',async({page})=>{
 const f=await fixture(page,{items:[item(1),item(2)]});await page.goto(`/admin/media?batch_id=${batchId}&view=groups`);await expect(plan(page).getByRole('button',{name:'Thêm 2 tệp vào sản phẩm',exact:true})).toBeEnabled();
 f.detail.items[0].candidates[0].groupId='92000000-0000-4000-8000-000000000099';await plan(page).getByRole('button',{name:'Thêm 2 tệp vào sản phẩm',exact:true}).click();await expect(plan(page).getByRole('alert')).toContainText('Gợi ý đã thay đổi');expect(f.calls.filter(c=>c.method==='POST')).toEqual([]);
});

test('batch processing stops after the current file and leaves later files untouched',async({page})=>{
 const f=await fixture(page,{items:[item(1),item(2)],superAdmin:true});let release!:()=>void;const gate=new Promise<void>(r=>{release=r;});await page.route(`**/media-batches/${batchId}/apply`,async route=>{await gate;await route.fallback();});await page.goto(`/admin/media?batch_id=${batchId}&view=groups`);
 await plan(page).getByRole('button',{name:'Thêm 2 tệp và công bố ảnh',exact:true}).click();try{await expect.poll(()=>f.calls.filter(c=>c.path.endsWith('/confirm')).length).toBe(1);await page.getByRole('button',{name:'Dừng sau tệp hiện tại',exact:true}).click();}finally{release();}
 await expect(plan(page).getByRole('button',{name:'Thêm 1 tệp và công bố ảnh',exact:true})).toBeEnabled();expect(f.calls.filter(c=>c.path.endsWith('/confirm'))).toHaveLength(1);expect(f.detail.items[1].status).toBe('suggested');
});

test('readers cannot upload or assign, including files whose content conflicts with the suggested product',async({page})=>{
 const conflict=item(1);conflict.local_analysis={model:'fixture',observed_codes:['OTHER'],visible_text:[],description:'',uncertainty:'',analyzed_pages:1};const f=await fixture(page,{items:[conflict],reader:true});await page.goto(`/admin/media?batch_id=${batchId}&view=groups`);
 await expect(page.getByRole('button',{name:'Chọn tệp',exact:true})).toBeDisabled();await expect(plan(page).getByRole('button',{name:'Thêm 0 tệp vào sản phẩm',exact:true})).toBeDisabled();await openFile(page,'thiet-bi-1.png');await expect(page.locator('[data-media-item]')).toContainText('không khớp');await expect(page.getByRole('button',{name:'Lưu ảnh vào sản phẩm',exact:true})).toHaveCount(0);expect(f.calls.filter(c=>c.method==='POST')).toEqual([]);
});

test('upload keeps its Excel context and a failed upload creates no empty batch',async({page})=>{
 const f=await fixture(page);await page.goto(`/admin/media?import_batch_id=${importId}`);await page.getByLabel('Chọn ảnh hoặc PDF',{exact:true}).setInputFiles({name:'new.png',mimeType:'image/png',buffer:Buffer.from(svg)});await expect(page.getByRole('heading',{name:'new.png',exact:true})).toBeVisible();expect(f.calls.find(c=>c.method==='POST'&&c.path===root)?.body.import_batch_id).toBe(importId);expect(f.created()).toBe(true);await page.getByRole('button',{name:'Lượt mới',exact:true}).click();await expect(plan(page)).toHaveCount(0);
});

test('failed uploads stay retryable without creating an empty work batch',async({page})=>{
 const f=await fixture(page,{uploadFails:true});await page.goto('/admin/media');await page.getByLabel('Chọn ảnh hoặc PDF',{exact:true}).setInputFiles({name:'new.png',mimeType:'image/png',buffer:Buffer.from(svg)});await expect(page.getByRole('alert').filter({hasText:'Không thêm được file nào'})).toBeVisible();await expect(page.getByRole('button',{name:'Chọn tệp',exact:true})).toBeEnabled();expect(f.created()).toBe(false);
});

test('the batch plan is responsive, keyboard accessible and has no write before its primary action',async({page})=>{
 const unmatched=item(3,'unmatched');unmatched.candidates=[];const f=await fixture(page,{items:[item(1),item(2),unmatched]});const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));page.on('console',message=>{if(message.type()==='error')errors.push(message.text());});const artifacts=path.resolve(__dirname,'../../tmp/qa-artifacts/interface-previews');await mkdir(artifacts,{recursive:true});await page.setViewportSize({width:1440,height:900});await page.goto(`/admin/media?batch_id=${batchId}&view=groups`);
 await expect(page.getByRole('region',{name:'Gán vào Ổ cắm máy tính'}).locator('img').first()).toBeVisible();await page.screenshot({path:path.join(artifacts,'media-workspace-desktop.png'),fullPage:true});
 for(const width of[320,390,768,1024,1440]){await page.setViewportSize({width,height:900});expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);await expect(page.getByRole('button',{name:'Lượt mới',exact:true})).toBeVisible();const launcher=page.getByRole('button',{name:'Mở NIA',exact:true});await expect(launcher).toBeInViewport();const apply=plan(page).getByRole('button',{name:'Thêm 2 tệp vào sản phẩm',exact:true});await apply.scrollIntoViewIfNeeded();const robot=(await launcher.boundingBox())!,action=(await apply.boundingBox())!;expect(robot.x<action.x+action.width&&robot.x+robot.width>action.x&&robot.y<action.y+action.height&&robot.y+robot.height>action.y).toBe(false);}
 await page.setViewportSize({width:390,height:844});await page.screenshot({path:path.join(artifacts,'media-workspace-mobile.png'),fullPage:true});expect((await new AxeBuilder({page}).withTags(['wcag2a','wcag2aa','wcag21aa']).analyze()).violations).toEqual([]);expect(errors).toEqual([]);expect(f.calls.filter(c=>c.method==='POST')).toEqual([]);
});

test('NIA sees the current batch and explains its exceptions only when requested',async({page})=>{
 const f=await fixture(page,{items:[item(1)]});await page.goto(`/admin/media?batch_id=${batchId}&view=groups`);await page.getByRole('button',{name:'Mở NIA',exact:true}).click();const chat=page.getByRole('dialog',{name:'NIA hỗ trợ nhanh'});await expect(chat.getByRole('region',{name:'Lượt ảnh đang mở'})).toContainText('Đã nhận ra sản phẩm');expect(f.calls.filter(c=>c.path.endsWith('/messages'))).toEqual([]);
 await chat.getByRole('button',{name:'Nhờ NIA xem các tệp còn vướng'}).click();await expect.poll(()=>f.calls.find(c=>c.path.endsWith('/messages'))?.body.context).toEqual({resource:'media',id:batchId});expect(f.calls.filter(c=>c.path.endsWith('/analysis-jobs')&&c.method==='POST')).toEqual([]);await expect(chat.getByRole('link',{name:'Mở NIA toàn màn hình'})).toHaveAttribute('href',`/admin/nia?media_batch_id=${batchId}`);
});

test('individual image and PDF previews stay available from the contact sheet',async({page})=>{
 const pdf=item(2);pdf.mime_type='application/pdf';pdf.original_filename='thong-so.pdf';await fixture(page,{items:[item(1),pdf]});await page.route('**/files/*/download',route=>route.fulfill({contentType:'application/pdf',body:smallPdf()}));await page.goto(`/admin/media?batch_id=${batchId}&view=groups`);await openFile(page,'thiet-bi-1.png');await page.getByRole('button',{name:'Phóng to ảnh',exact:true}).click();await expect(page.getByRole('img',{name:'Ảnh phóng to: thiet-bi-1.png'})).toBeVisible();await page.keyboard.press('Escape');await page.keyboard.press('Escape');await openFile(page,'thong-so.pdf');const navigated=page.waitForEvent('framenavigated',frame=>frame.url().startsWith('blob:'));await page.getByRole('button',{name:'Xem PDF',exact:true}).click();const frame=await navigated;await frame.waitForLoadState('load');const dialog=page.getByRole('dialog',{name:'thong-so.pdf',exact:true});await expect(dialog.locator('iframe')).toBeVisible();
 if(nativePdfViewer){const sharp=createRequire(path.resolve('../api/package.json'))('sharp') as typeof import('sharp').default;await expect.poll(async()=>{const{data}=await sharp(await dialog.locator('iframe').screenshot()).removeAlpha().raw().toBuffer({resolveWithObject:true});let white=0;for(let i=0;i<data.length;i+=3)if(data[i]>240&&data[i+1]>240&&data[i+2]>240)white++;return white;}).toBeGreaterThan(50000);}
});

test('a saved batch survives history and AI progress outages with an explicit retry',async({page})=>{
 const f=await fixture(page,{items:[item(1)],historyOffline:true});f.jobsOffline(true);await page.goto(`/admin/media?batch_id=${batchId}&view=groups`);await expect(plan(page)).toContainText('Ổ cắm máy tính');await expect(page.getByRole('alert',{name:'Không tải được danh sách lượt media'})).toBeVisible();await expect(page.getByRole('region',{name:'Tiến trình đọc tệp'})).toContainText('Chưa đọc được tiến trình AI.');f.historyOnline();f.jobsOffline(false);await page.getByRole('button',{name:'Tải lại danh sách lượt'}).click();await page.getByRole('button',{name:'Đọc lại tiến trình'}).click();await expect(page.getByRole('region',{name:'Tiến trình đọc tệp'})).toHaveCount(0);
});

test('many running jobs remain outside the ready plan and thumbnails load near visible tiles',async({page})=>{
 const f=await fixture(page,{items:Array.from({length:150},(_,i)=>item(i+1)),running:true});await page.setViewportSize({width:1440,height:900});await page.goto(`/admin/media?batch_id=${batchId}&view=groups`);await expect(plan(page).getByRole('button',{name:'Thêm 0 tệp vào sản phẩm',exact:true})).toBeDisabled();await expect(plan(page).getByText('AI đang đọc…').first()).toBeVisible();const previews=()=>f.calls.filter(c=>c.path.endsWith('/preview'));expect(previews().length).toBeLessThan(35);await page.getByRole('button',{name:'Xem và sửa thiet-bi-150.png',exact:true}).scrollIntoViewIfNeeded();await expect.poll(()=>previews().some(c=>c.path.includes(item(150).file_id))).toBe(true);expect(f.calls.filter(c=>c.method==='POST')).toEqual([]);
});

test('more than fifty matched files can be added in one explicitly reviewed batch',async({page})=>{
 const f=await fixture(page,{items:Array.from({length:51},(_,i)=>item(i+1))});await page.goto(`/admin/media?batch_id=${batchId}&view=groups`);await expect(plan(page).getByRole('button',{name:'Thêm 51 tệp vào sản phẩm',exact:true})).toBeEnabled();expect(f.calls.filter(c=>c.method==='POST')).toEqual([]);await plan(page).getByRole('button',{name:'Thêm 51 tệp vào sản phẩm',exact:true}).click();await expect.poll(()=>f.calls.filter(c=>c.path.endsWith('/apply')).length,{timeout:40000}).toBe(51);expect(new Set(f.calls.filter(c=>c.path.endsWith('/confirm')).map(c=>c.path)).size).toBe(51);expect(f.unexpected).toEqual([]);
});

test('one shared product choice covers multiple unmatched folders and deferred files stay out of the write',async({page})=>{
 const files=[item(1,'unmatched'),item(2,'unmatched'),item(3,'unmatched'),item(4,'unmatched')];files.forEach((file,i)=>{file.candidates=[];file.source_path=`${i<2?'Front':'Back'}/${file.original_filename}`;});const f=await fixture(page,{items:files});await page.goto(`/admin/media?batch_id=${batchId}&view=groups`);await page.getByText('Chọn chung sản phẩm cho toàn bộ 4 tệp',{exact:true}).click();await page.getByRole('searchbox',{name:'Chọn một sản phẩm cho 4 tệp',exact:true}).fill('Bộ nguồn');await page.getByRole('button',{name:'Bộ nguồn 24V Chọn cho 4 tệp',exact:true}).click();await expect(plan(page).getByRole('button',{name:'Thêm 4 tệp vào sản phẩm',exact:true})).toBeEnabled();await plan(page).getByRole('button',{name:'Để sau',exact:true}).last().click();await plan(page).getByRole('button',{name:'Thêm 3 tệp vào sản phẩm',exact:true}).click();await expect.poll(()=>f.calls.filter(c=>c.path.endsWith('/apply')).length).toBe(3);expect(f.detail.items[3].status).toBe('unmatched');
});

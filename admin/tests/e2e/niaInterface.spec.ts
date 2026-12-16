import { openNiaAction } from './niaUi';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import type { NiaDetail } from '../../src/features/nia/nia.types';

const artifacts = path.resolve(__dirname, '../../tmp/qa-artifacts/interface-previews');
const conversationId = '81000000-0000-4000-8000-000000000001';
const auth = {
  accessToken: 'interface-test-access', refreshToken: 'interface-test-refresh',
  user: { id: 'interface-user', email: 'interface@example.invalid', display_name: 'Nhân viên Song Thành', status: 'active' },
  roles: ['editor'],
  permissions: ['ai.use', 'product_group.read', 'quote.read', 'contact.read', 'contact_note.create', 'file.read', 'redirect.read', 'redirect.create']
};

async function mockAdmin(page: Page, granted = auth.permissions, roles = auth.roles) {
  const detail: NiaDetail = { conversation: { id: conversationId, title: 'Tra cứu thiết bị' }, workflows: [], proposals: [] };
  const calls: { path: string; method: string; body: Record<string, unknown> | null }[] = [];
  const unexpected: string[] = [];
  let failMessage = false;
  let messageStatus: 'completed' | 'failed' | 'cancelled' | 'running' = 'completed';
  let created = false;
  const memories: {id:string;title:string;body:string;version:number;expires_at:string}[]=[];
  const health = { provider: 'openai', live_requests_enabled: false };
  await page.addInitScript((session) => {
    sessionStorage.setItem('song-thanh-admin-auth', JSON.stringify(session));
  }, { ...auth, permissions: granted, roles });
  // Every API response is local to the test. No record or paid AI request reaches the backend.
  await page.route('**/*', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin === 'http://localhost:3001' && !url.pathname.startsWith('/api/')) return route.continue();
    const apiPath = url.pathname.replace(/^\/api/, '');
    if (apiPath === '/public/site-shell') return route.fulfill({ json: { ok: true, data: {} } });
    if (!apiPath.startsWith('/auth/') && !apiPath.startsWith('/song-thanh/')) {
      unexpected.push(request.url());
      return route.abort();
    }
    const body = request.postData() ? request.postDataJSON() : null;
    calls.push({ path: apiPath, method: request.method(), body });
    const json = (data: unknown) => route.fulfill({ json: { ok: true, data } });
    if (apiPath === '/song-thanh/operations/overview') return json({counts:{mine:0,available:0,blocked:0,due:0,open:0},capabilities:['media'],as_of:new Date().toISOString(),attention:[]});
    if (apiPath === '/auth/me') return json({ user: auth.user, roles, permissions: granted });
    if (apiPath === '/auth/logout') return json({});
    if (apiPath.endsWith('/nia/memories')) {
      if(request.method()==='POST') {memories.push({id:'memory-1',title:String(body.title),body:String(body.body),version:1,expires_at:'2027-01-11T00:00:00Z'});return json(memories[0]);}
      return json({items:memories});
    }
    if(apiPath.endsWith('/memories/memory-1/revoke')) {memories.splice(0);return json({revoked:true});}
    if(apiPath.endsWith('/pause')) {const flow=detail.workflows.find(item=>item.status==='running');if(flow){flow.status='paused';flow.resumable=true;}return json({paused:true});}
    if(apiPath.endsWith('/resume')) {const flow=detail.workflows.find(item=>item.resumable);if(flow){flow.status='completed';flow.resumable=false;}return json({status:'completed'});}
    if (apiPath.endsWith('/nia/health')) return json(health);
    if (apiPath.endsWith('/nia/tools') && request.method() === 'GET') return json({ items: [{ name: 'navigation_find', description: 'Tìm chức năng quản trị', required_permissions: [] }, { name: 'product_search', description: 'Tìm sản phẩm', required_permissions: ['product_group.read'] }, { name: 'contact_search', description: 'Tìm liên hệ', required_permissions: ['contact.read'] }, { name: 'operations_overview', description: 'Việc cần ưu tiên', required_permissions: ['contact.read'] }] });
    if (apiPath.endsWith('/nia/conversations')) {
      if (request.method() === 'POST') { created = true; return json(detail.conversation); }
      return json({ items: created ? [detail.conversation] : [] });
    }
    if (apiPath.endsWith('/messages')) {
      if (failMessage) return route.fulfill({ status: 503, json: { ok: false, error: { code: 'TEST_OFFLINE', message: 'Chưa thể kết nối. Hãy thử lại.' } } });
      detail.workflows.push({
        id: `flow-${detail.workflows.length}`, question: String(body?.question), context: body?.context as { resource?: string; id?: string } ?? {}, status: messageStatus, error_code: ['completed','running'].includes(messageStatus) ? null : messageStatus === 'cancelled' ? 'AI_CANCELLED' : 'AI_TIMEOUT', needs_refresh: false,
        result: messageStatus === 'completed' ? { kind: 'source', answer: 'Đã tìm thấy thiết bị phù hợp trong danh mục Song Thành.', source_ids: ['source-1'] } : null,
        work_context:body?.context?.work_id?{title:body.context.work_source==='media'?'Ảnh thiết bị cần kiểm tra':'Khách cần báo giá',source_module:body.context.work_source,route:'/work',blocker_reason:'Còn dữ liệu cần đối chiếu.'}:null,
        activity:messageStatus==='running'?{tool_name:'media_batch',completed:1}:null,
        evidence: [{ evidence_id: 'source-1', tool_name: 'product_search', kind: 'source', read_at: '2026-12-06T03:00:00Z', required_permissions: ['product_group.read'], data: { items: [{ id: '82000000-0000-4000-8000-000000000001', name: 'Thiết bị thử giao diện', status: 'active' }] } }],
        steps: [{ id: 'step-1', tool_name: 'product_search', status: 'completed', error_code: null }]
      });
      return json({ status: messageStatus });
    }
    if (apiPath.endsWith(`/conversations/${conversationId}`)) return json(detail);
    if (apiPath === '/song-thanh/contacts') return json({ items: [{ id: '83000000-0000-4000-8000-000000000001', full_name: 'Khách hàng cần tư vấn', company_name: 'Công ty Kỹ thuật Minh An' }], pagination: { total: 1, page: 1, page_size: 12 } });
    if (apiPath.startsWith('/song-thanh/contacts/')) return json({ contact: { id: apiPath.split('/').at(-1), full_name: 'Khách hàng cần tư vấn', assigned_to: null }, assignee_options: [{ id: 1, display_name: 'Nhân viên Song Thành' }] });
    if (apiPath.endsWith('/tools') && request.method() === 'POST') {
      if (body?.name === 'operations_overview') {
        detail.workflows.push({ id: 'work-overview', question: 'Đọc dữ liệu: operations_overview', status: 'completed', error_code: null, needs_refresh: false, result: { kind: 'source', answer: 'Có một đợt tài liệu cần chọn đích gán.', source_ids: ['work-source'] }, evidence: [{ evidence_id: 'work-source', tool_name: 'operations_overview', kind: 'source', read_at: '2026-12-06T03:00:00Z', required_permissions: ['contact.read'], data: { counts: { mine: 2, available: 1, blocked: 1, due: 0 }, items: [{ id: '84000000-0000-4000-8000-000000000001', title: 'Tài liệu thiết bị tháng 12', path: '/media?batch_id=84000000-0000-4000-8000-000000000001', blocker_reason: 'Một tệp chưa xác định được đích gán.' }, { title: 'Đường dẫn không hợp lệ', path: '/contacts/../../users?email=private@example.com' }] } }], steps: [] });
        return json({});
      }
      detail.workflows.push({ id: `read-${detail.workflows.length}`, question: `Đọc dữ liệu: ${body?.name}`, status: 'completed', error_code: null, needs_refresh: false, result: { kind: 'source', answer: 'Đã tìm thấy liên hệ phù hợp.', source_ids: ['contact-source'] }, evidence: [{ evidence_id: 'contact-source', tool_name: 'contact_search', kind: 'source', read_at: '2026-12-06T03:00:00Z', required_permissions: ['contact.read'], data: { items: [{ id: '83000000-0000-4000-8000-000000000001', full_name: 'Khách hàng cần tư vấn', status: 'new' }] } }], steps: [] });
      return json({});
    }
    if (apiPath.endsWith('/proposals') && request.method() === 'POST') {
      const operation = body?.operation;
      detail.proposals.push({ id: `guided-proposal-${detail.proposals.length}`, status: 'pending', expires_at: '2030-01-01T00:00:00Z', required_permissions: [operation === 'assignment' ? 'contact.assign' : operation === 'status' ? 'contact.update_status' : 'contact_note.create'], spec: body as unknown as NiaDetail['proposals'][number]['spec'], preview: { field: operation === 'assignment' ? 'assigned_to' : operation === 'status' ? 'status' : 'note', before: operation === 'status' ? 'new' : null, after: body?.value, warning: operation === 'note' ? 'Chỉ ghi chú nội bộ; không gửi cho khách hàng.' : '' } });
      return json({});
    }
    if (apiPath.endsWith('/confirm') || apiPath.endsWith('/cancel')) { const proposal = detail.proposals.find((item) => item.id === apiPath.split('/').at(-2)); if (proposal) proposal.status = apiPath.endsWith('/confirm') ? 'completed' : 'cancelled'; return json({}); }
    if (apiPath.endsWith('/feedback')) return json({});
    if (request.method() !== 'GET') {
      unexpected.push(`${request.method()} ${apiPath}`);
      return route.abort();
    }
    return json({ items: [], unread_count: 0, total: 0, page: 1, page_size: 20, next_cursor: null });
  });
  return { detail, calls, unexpected, failMessages: (value: boolean) => { failMessage = value; }, finishMessagesAs: (status: typeof messageStatus) => { messageStatus = status; }, useLive: () => { health.provider = 'openai'; health.live_requests_enabled = true; } };
}

async function enterChat(page:Page){await expect(page.getByRole('region',{name:'Không gian NIA',exact:true})).toBeVisible();const button=page.getByRole('button',{name:'Trao đổi với NIA',exact:true});if(await button.isVisible())await button.click();}
async function newConversation(page:Page){await page.getByRole('button',{name:'Mở lịch sử trò chuyện',exact:true}).click();await page.getByRole('button',{name:'Cuộc trò chuyện mới',exact:true}).click();}
async function screenshot(page: Page, name: string) {
  await mkdir(artifacts, { recursive: true });
  await page.screenshot({ path: path.join(artifacts, name), fullPage: true });
}

test('one floating NIA launcher has the same position and controls on overview, work and media',async({page})=>{
 const f=await mockAdmin(page,[...auth.permissions,'product_variant.read']);
 await page.route('**/dashboard/analytics?**',route=>route.fulfill({json:{ok:true,data:{range:{mode:'days',year:2026,month:null,start_date:'2026-12-14',end_date:'2026-12-15',label:'20 ngày gần nhất'},traffic:{total:0,series:[{key:'2026-12-14',label:'14/12',view_count:0},{key:'2026-12-15',label:'15/12',view_count:0}]},top_products:[]}}}));
 await page.route('**/operations/work?**',route=>route.fulfill({json:{ok:true,data:{items:[],capabilities:['media'],pagination:{page:1,page_size:20,total:0,page_count:1}}}}));
 await page.emulateMedia({reducedMotion:'reduce'});
 for(const width of [1440,390]){
  await page.setViewportSize({width,height:900});let expected:unknown;
  for(const route of ['dashboard','work','media']){
   await page.goto(`/admin/${route}`);await page.mouse.move(0,0);
   const launcher=page.getByRole('button',{name:'Mở NIA',exact:true});await expect(launcher).toHaveCount(1);await expect(launcher).toBeInViewport();await expect(page.getByRole('button',{name:'Hỏi NIA',exact:true})).toHaveCount(0);
   const placement=await launcher.evaluate(element=>{const css=getComputedStyle(element);return{position:css.position,right:css.right,bottom:css.bottom,width:css.width,minHeight:css.minHeight};});
   if(expected)expect(placement).toEqual(expected);else expected=placement;
   await screenshot(page,`nia-shared-launcher-${route}-${width}.png`);
   await launcher.click();const dialog=page.getByRole('dialog',{name:'NIA hỗ trợ nhanh',exact:true});await expect(dialog).toBeVisible();await expect(dialog.getByRole('button',{name:'Đóng NIA',exact:true})).toBeVisible();await page.keyboard.press('Escape');await expect(dialog).toBeHidden();await expect(launcher).toBeFocused();
  }
 }
 expect(f.calls.filter(call=>call.method==='POST')).toEqual([]);expect(f.unexpected).toEqual([]);
});

for(const surface of ['full','quick'] as const) {
test(`media work names the exact remaining files outside sources and keeps follow-up questions on the same work: ${surface}`,async({page})=>{
 const f=await mockAdmin(page,[...auth.permissions,'product_variant.read']);f.useLive();
 await page.setViewportSize({width:1440,height:900});await page.goto(surface==='full'?'/admin/nia':'/admin/access-denied');if(surface==='quick')await page.getByRole('button',{name:'Mở NIA',exact:true}).click();await enterChat(page);await page.getByLabel('Nội dung cần hỗ trợ').fill('Kiểm tra đợt ảnh này');await page.getByRole('button',{name:'Gửi NIA',exact:true}).click();
 await expect.poll(()=>f.detail.workflows.length).toBe(1);
 const batchId='82000000-0000-4000-8000-000000000009',itemId='84000000-0000-4000-8000-000000000003';
 const flow=f.detail.workflows[0];flow.context={resource:'media',id:batchId,work_source:'media',work_id:batchId};flow.work_context={title:'Ảnh ổ cắm tháng 12',source_module:'media',route:`/media?batch_id=${batchId}`};flow.status='running';flow.result=null;flow.activity={tool_name:'media_batch',completed:1};
 flow.evidence.push({evidence_id:'media-snapshot',tool_name:'media_batch',kind:'source',read_at:'2026-12-15T05:00:00Z',required_permissions:['file.read','product_group.read','product_variant.read'],data:{batch:{id:batchId,batch_name:'Ảnh ổ cắm tháng 12'},counts:{total:12,applied:10,unfinished:2},items:[{id:itemId,original_filename:'01_SCUE.webp',status:'unmatched',candidates:[]},{id:'84000000-0000-4000-8000-000000000004',original_filename:'01_SCSS.webp',status:'suggested',candidates:[{variant_name:'SCS/S'}]}]}});
 await page.reload();if(surface==='quick')await page.getByRole('button',{name:'Mở NIA',exact:true}).click();await enterChat(page);
 const current=page.getByRole('status',{name:'Tiến độ hiện tại',exact:true});await expect(current).toContainText('01_SCUE.webp');await expect(current).toContainText('01_SCSS.webp');await expect(current).toBeInViewport();
 await expect(page.getByRole('button',{name:'Gửi thông tin và tiếp tục',exact:true})).toHaveCount(0);
 flow.status='partial';flow.result={kind:'insufficient',answer:'Đã kiểm tra 2 tệp. Bạn xác nhận mã SC68NC1063 là gì?\n\nTrước tiên, xác nhận mã của SCUE là gì?',source_ids:['media-snapshot']};await page.reload();if(surface==='quick')await page.getByRole('button',{name:'Mở NIA',exact:true}).click();await enterChat(page);
 const state=page.getByRole('region',{name:'Tiếp tục công việc: Ảnh ổ cắm tháng 12',exact:true});await expect(state).toContainText('2 tệp còn cần xử lý');await expect(state).toContainText('01_SCUE.webp');await expect(state.getByRole('link',{name:'Xem tệp',exact:true})).toHaveAttribute('href',`/admin/media?batch_id=${batchId}&item_id=${itemId}`);await expect(state.getByText('01_SCSS.webp',{exact:true})).toBeHidden();await expect(page.getByText(flow.result.answer,{exact:true})).toBeHidden();
 await screenshot(page,`nia-next-step-${surface}.png`);if(surface==='quick'){await page.setViewportSize({width:390,height:844});await expect(state.getByText('01_SCUE.webp',{exact:true})).toBeInViewport();await expect(state.getByRole('button',{name:'Gửi thông tin và tiếp tục',exact:true})).toBeInViewport();await screenshot(page,'nia-next-step-phone.png');expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);await page.setViewportSize({width:1440,height:900});}
 await page.getByRole('button',{name:'Nhắn yêu cầu khác',exact:true}).click();await page.getByLabel('Nội dung cần hỗ trợ').fill('Bản nháp riêng của tôi');await state.getByLabel('Ảnh này thuộc sản phẩm nào?',{exact:true}).fill('SCUE, ổ cắm đơn 3 chấu');f.failMessages(true);await state.getByRole('button',{name:'Gửi thông tin và tiếp tục',exact:true}).click();await expect(state.getByRole('alert')).toContainText('Thông tin bạn nhập vẫn được giữ lại');await expect(state.getByLabel('Ảnh này thuộc sản phẩm nào?',{exact:true})).toHaveValue('SCUE, ổ cắm đơn 3 chấu');await expect(page.getByLabel('Nội dung cần hỗ trợ')).toHaveValue('Bản nháp riêng của tôi');
 f.failMessages(false);await state.getByRole('button',{name:'Gửi thông tin và tiếp tục',exact:true}).click();await expect.poll(()=>f.calls.filter(call=>call.path.endsWith('/messages')).length).toBe(3);const messages=f.calls.filter(call=>call.path.endsWith('/messages'));expect(messages[2].body?.context).toEqual(flow.context);expect(messages[2].body?.question).toContain('01_SCUE.webp');expect(messages[2].body?.question).toContain('SCUE, ổ cắm đơn 3 chấu');expect(messages[1].body?.request_key).toBe(messages[2].body?.request_key);await expect(page.getByLabel('Nội dung cần hỗ trợ')).toHaveValue('Bản nháp riêng của tôi');
 expect(f.unexpected).toEqual([]);
});
}

test('clarification switches to a specific conflicting file, offers real catalogue choices and keeps that file after replying',async({page})=>{
 const f=await mockAdmin(page,[...auth.permissions,'product_variant.read']);await page.goto('/admin/nia');await page.getByLabel('Nội dung cần hỗ trợ').fill('Làm hết công việc còn lại');await page.getByRole('button',{name:'Gửi NIA',exact:true}).click();await expect.poll(()=>f.detail.workflows.length).toBe(1);
 const batch='82000000-0000-4000-8000-000000000009',first='84000000-0000-4000-8000-000000000003',second='84000000-0000-4000-8000-000000000004',product='82000000-0000-4000-8000-000000000001';
 const source={evidence_id:'snapshot',tool_name:'media_batch',kind:'source',read_at:'2026-12-15T05:00:00Z',required_permissions:['file.read'],data:{batch:{id:batch,batch_name:'Ảnh thiết bị'},counts:{unfinished:2},items:[{id:first,original_filename:'01_SCUE.webp',status:'unmatched'},{id:second,original_filename:'01_SC68NC1063.webp',status:'unmatched'}]}};
 const analysis={evidence_id:'checked',tool_name:'media_apply_matches',kind:'source',read_at:'2026-12-15T05:01:00Z',required_permissions:['file.read'],data:{batch_id:batch,needs_information:2,remaining_eligible:0,missing_examples:[{item_id:first,filename:'01_SCUE.webp',sources:[{model_code:'SCUE',brand:'SINO'}]},{item_id:second,filename:'01_SC68NC1063.webp',conflicts:[{source_model:'SC68N/C1063',current_model:'SC68N/C1060'}]}]}};
 f.detail.workflows[0].evidence=[source,analysis];f.detail.workflows[0].status='partial';f.detail.workflows[0].result={kind:'insufficient',answer:'Còn 2 tệp cần bổ sung.',source_ids:['snapshot']};await page.reload();
 const region=page.getByRole('region',{name:'Tiếp tục công việc: Ảnh thiết bị',exact:true});await expect(region.getByLabel('Sản phẩm nào trong danh mục sẽ nhận ảnh này?',{exact:true})).toBeVisible();await region.getByText('1 tệp còn lại',{exact:true}).click();await region.getByRole('button',{name:'01_SC68NC1063.webp',exact:true}).click();await expect(region.getByLabel('Mã và thông số nào đúng trên sản phẩm thực tế?',{exact:true})).toBeVisible();await expect(region).toContainText('Nguồn ghi SC68N/C1063, sản phẩm hiện có ghi SC68N/C1060.');
 await page.route('**/song-thanh/product-groups?**',route=>route.fulfill({json:{ok:true,data:{items:[{id:product,name:'Aptomat 63 A'}]}}}));await region.getByRole('button',{name:'Chọn sản phẩm có sẵn',exact:true}).click();await region.getByRole('button',{name:'Aptomat 63 A',exact:true}).click();await expect(region).not.toContainText(product);await region.getByRole('button',{name:'Gửi thông tin và tiếp tục',exact:true}).click();await expect.poll(()=>f.detail.workflows.length).toBe(2);
 const message=f.calls.filter(call=>call.path.endsWith('/messages')).at(-1)!;expect(message.body?.context).toEqual({resource:'media',id:batch});expect(message.body?.question).toContain('01_SC68NC1063.webp');expect(message.body?.question).toContain('Aptomat 63 A');await expect(page.getByLabel('Lịch sử công việc')).not.toContainText(product);
 const latest=f.detail.workflows.at(-1)!;latest.status='partial';latest.evidence=[source,analysis];latest.result={kind:'insufficient',answer:'Cần xác nhận thêm thông số.',source_ids:['snapshot']};await page.reload();await expect(page.getByRole('button',{name:'Gửi thông tin và tiếp tục',exact:true})).toHaveCount(1);await expect(page.getByLabel('Mã và thông số nào đúng trên sản phẩm thực tế?',{exact:true})).toBeVisible();
 latest.needs_refresh=true;await page.reload();await expect(page.getByRole('button',{name:'Gửi thông tin và tiếp tục',exact:true})).toHaveCount(0);expect(f.unexpected).toEqual([]);
});

test('long legacy answers open with a short lead and preserve the full explanation on request',async({page})=>{
 const f=await mockAdmin(page);await page.goto('/admin/nia');await page.getByLabel('Nội dung cần hỗ trợ').fill('Xem còn thiếu gì');await page.getByRole('button',{name:'Gửi NIA',exact:true}).click();await expect.poll(()=>f.detail.workflows.length).toBe(1);
 const answer='Đã kiểm tra các thông tin đang có. '+('Phần đối chiếu chi tiết được giữ để xem khi cần. '.repeat(25));f.detail.workflows[0].result={kind:'source',answer,source_ids:['source-1']};await page.reload();await expect(page.getByText(answer,{exact:true})).toBeHidden();await expect(page.getByText('Đã kiểm tra các thông tin đang có.',{exact:true})).toBeVisible();await page.getByText('Đọc phản hồi đầy đủ',{exact:true}).click();await expect(page.getByText(answer,{exact:true})).toBeVisible();
 f.detail.workflows[0].result={kind:'source',answer:'Còn 2 tệp cần xác nhận.',details:answer,source_ids:['source-1']};await page.reload();await expect(page.getByText('Còn 2 tệp cần xác nhận.',{exact:true})).toBeVisible();await expect(page.getByText(answer,{exact:true})).toBeHidden();await page.getByText('Chi tiết kết quả xử lý',{exact:true}).click();await expect(page.getByText(answer,{exact:true})).toBeVisible();
});

test('answers stay in NIA, pin the chosen model and advance through two files without opening another page',async({page})=>{
 const f=await mockAdmin(page,[...auth.permissions,'product_variant.read','product_group.update']);f.useLive();await page.goto('/admin/nia');await page.getByLabel('Nội dung cần hỗ trợ').fill('Xử lý hết đợt ảnh');await page.getByRole('button',{name:'Gửi NIA',exact:true}).click();await expect.poll(()=>f.detail.workflows.length).toBe(1);
 const batch='82000000-0000-4000-8000-000000000091',first='84000000-0000-4000-8000-000000000091',second='84000000-0000-4000-8000-000000000092',group='85000000-0000-4000-8000-000000000091',model='86000000-0000-4000-8000-000000000092';
 const origin=f.detail.workflows[0];origin.context={resource:'media',id:batch};origin.status='partial';origin.result={kind:'insufficient',answer:'Cần chọn sản phẩm nhận ảnh.',source_ids:['batch-source']};
 const items=[{id:first,file_id:'87000000-0000-4000-8000-000000000091',original_filename:'01_SCUE.webp',status:'unmatched'},{id:second,file_id:'87000000-0000-4000-8000-000000000092',original_filename:'01_SCU.webp',status:'unmatched'}];
 origin.evidence=[{evidence_id:'batch-source',tool_name:'media_batch',kind:'source',read_at:'2026-12-16T05:00:00Z',required_permissions:['file.read','product_group.read','product_variant.read'],data:{batch:{id:batch,batch_name:'Hai ảnh ổ cắm'},counts:{total:2,unfinished:2,applied:0},items}}];
 await page.route('**/product-groups?**',route=>route.fulfill({json:{ok:true,data:{items:[{id:group,name:'Ổ cắm trong danh mục'}]}}}));
 await page.route('**/product-variants?**',route=>{expect(new URL(route.request().url()).searchParams.get('product_group_id')).toBe(group);return route.fulfill({json:{ok:true,data:{items:[{id:'86000000-0000-4000-8000-000000000091',model_code:'MODEL-1'},{id:model,model_code:'MODEL-2'}]}}});});
 const replies:Array<Record<string,unknown>>=[];
 await page.route('**/conversations/*/messages',route=>{
   const body=route.request().postDataJSON();replies.push(body);const remaining=replies.length===1?[items[1]]:[];
   f.detail.workflows.push({...structuredClone(origin),id:`89000000-0000-4000-8000-00000000009${replies.length}`,question:body.question,status:remaining.length?'partial':'completed',result:{kind:remaining.length?'insufficient':'draft',answer:remaining.length?'Đã gán ảnh đầu tiên. Tiếp tục ảnh còn lại.':'Đã gán xong 2 tệp.',source_ids:['batch-source']},evidence:[{...origin.evidence[0],data:{batch:{id:batch,batch_name:'Hai ảnh ổ cắm'},counts:{total:2,unfinished:remaining.length,applied:2-remaining.length},items:remaining}}]});
   return route.fulfill({json:{ok:true,data:{status:remaining.length?'partial':'completed'}}});
 });
 await page.reload();const state=page.getByRole('region',{name:'Tiếp tục công việc: Hai ảnh ổ cắm',exact:true});await expect(state).toContainText('01_SCUE.webp');await state.getByRole('button',{name:'Chọn sản phẩm có sẵn',exact:true}).click();await state.getByRole('button',{name:'Ổ cắm trong danh mục',exact:true}).click();await expect(state.getByRole('button',{name:'Gửi thông tin và tiếp tục',exact:true})).toBeDisabled();await state.getByRole('button',{name:'MODEL-2',exact:true}).click();await state.getByRole('button',{name:'Gửi thông tin và tiếp tục',exact:true}).click();
 await expect(state).toContainText('01_SCU.webp');await expect(state).not.toContainText('01_SCUE.webp');expect(replies[0].media_reply).toMatchObject({workflow_id:origin.id,item_id:first,product_group_id:group,product_variant_id:model});
 await page.setViewportSize({width:390,height:844});await state.getByLabel('Ảnh này thuộc sản phẩm nào?',{exact:true}).fill('Đây là mẫu còn lại, tiếp tục gán theo dữ liệu đã có.');await state.getByRole('button',{name:'Gửi thông tin và tiếp tục',exact:true}).click();await expect(page.getByText('Đã gán xong 2 tệp.',{exact:true})).toBeVisible();await expect(state).toHaveCount(0);expect(replies[1].media_reply).toMatchObject({workflow_id:'89000000-0000-4000-8000-000000000091',item_id:second});expect(replies).toHaveLength(2);await expect(page).toHaveURL(/\/admin\/nia$/);expect(f.unexpected).toEqual([]);
});

test('source verification failures explain the failed step and resume the answer without sending the task again',async({page})=>{
 const f=await mockAdmin(page);await page.goto('/admin/nia');await page.getByLabel('Nội dung cần hỗ trợ').fill('Kiểm tra công việc còn lại');await page.getByRole('button',{name:'Gửi NIA',exact:true}).click();await expect.poll(()=>f.detail.workflows.length).toBe(1);
 const flow=f.detail.workflows[0];Object.assign(flow,{status:'failed',result:null,error_code:'NIA_UNVERIFIED_SOURCE',resumable:true});await page.reload();
 const failure=page.getByRole('alert').filter({hasText:'chưa kiểm chứng được nguồn của câu trả lời'});
 await expect(failure).toBeVisible();await expect(page.getByRole('button',{name:'Gửi lại câu này',exact:true})).toHaveCount(0);await expect(page.getByLabel('Lịch sử công việc')).not.toContainText('NIA_UNVERIFIED_SOURCE');
 await page.route('**/workflows/*/resume',route=>{Object.assign(flow,{status:'completed',error_code:null,resumable:false,result:{kind:'source',answer:'Đã kiểm chứng lại kết quả từ dữ liệu đã đọc.',source_ids:['source-1']}});return route.fulfill({json:{ok:true,data:{status:'completed'}}});});
 await page.getByRole('button',{name:'Kiểm tra lại kết quả',exact:true}).click();await expect(page.getByText('Đã kiểm chứng lại kết quả từ dữ liệu đã đọc.',{exact:true})).toBeVisible();await expect(failure).toHaveCount(0);expect(f.calls.filter(call=>call.path.endsWith('/messages'))).toHaveLength(1);expect(f.unexpected).toEqual([]);
});

for (const surface of ['full', 'quick'] as const) {
  test(`sent message clears the composer while AI is still processing: ${surface}`, async ({ page }) => {
    const fixture = await mockAdmin(page);
    let release!: () => void;
    const responseGate = new Promise<void>((resolve) => { release = resolve; });
    await page.route('**/nia/conversations/*/messages', async (route) => {
      await responseGate;
      await route.fallback();
    });
    await page.goto(surface === 'full' ? '/admin/nia' : '/admin/access-denied');
    if (surface === 'quick') {await page.getByRole('button', { name: 'Mở NIA', exact: true }).click();await enterChat(page);}
    const workspace = page.getByRole('region', { name: 'Không gian NIA', exact: true });
    const composer = workspace.getByLabel('Nội dung cần hỗ trợ');
    await expect(workspace.getByText('Chưa kết nối AI', { exact: true })).toBeVisible();
    const question = 'bạn làm giúp mình được không';
    await composer.fill(question);
    await workspace.getByRole('button', { name: 'Gửi NIA', exact: true }).click();
    try {
      await expect(workspace.getByRole('status').filter({ hasText: 'NIA đang xử lý' })).toBeVisible();
      await expect(composer).toHaveValue('', { timeout: 1500 });
      await expect(workspace.getByLabel('Lịch sử công việc').getByText(question, { exact: true })).toHaveCount(1);
      await expect(composer).toBeEnabled();
      await composer.fill('Câu tiếp theo đang soạn');
      await screenshot(page, `nia-pending-${surface}.png`);
    } finally { release(); }
    await expect(workspace.getByText('Đã tìm thấy thiết bị phù hợp trong danh mục Song Thành.')).toBeVisible();
    await expect(composer).toHaveValue('Câu tiếp theo đang soạn');
    await expect(composer).toBeFocused();
    const sent = fixture.calls.filter((call) => call.path.endsWith('/messages'));
    expect(sent).toHaveLength(1);
    expect(sent[0].body?.question).toBe(question);
    expect(fixture.unexpected).toEqual([]);
  });
}

test('accepted failed and cancelled messages stay in history without refilling the composer', async ({ page }) => {
  const fixture = await mockAdmin(page);
  await page.goto('/admin/nia');
  const composer = page.getByLabel('Nội dung cần hỗ trợ');
  await expect(page.getByText('Chưa kết nối AI', { exact: true })).toBeVisible();
  for (const status of ['failed', 'cancelled'] as const) {
    fixture.finishMessagesAs(status);
    const question = `Nội dung cần giữ khi ${status}`;
    await composer.fill(question);
    await page.getByRole('button', { name: 'Gửi NIA', exact: true }).click();
    if(status==='cancelled')await expect(page.getByText('Yêu cầu đã kết thúc. Các thay đổi đã lưu được giữ lại.')).toBeVisible();
    else await expect(page.getByLabel('Lịch sử công việc').getByRole('alert').last()).toBeVisible();
    await expect(composer).toBeEnabled();
    await expect(composer).toHaveValue('');
    if(status==='cancelled')continue;
    fixture.finishMessagesAs('completed');
    await page.getByLabel('Lịch sử công việc').getByRole('button',{name:'Gửi lại câu này',exact:true}).last().click();
    await expect(composer).toBeEnabled();
    await expect(composer).toHaveValue('');
    const sent = fixture.calls.filter((call) => call.path.endsWith('/messages') && call.body?.question === question);
    expect(sent).toHaveLength(2);
    expect(sent[0].body?.request_key).not.toBe(sent[1].body?.request_key);
  }
  expect(fixture.unexpected).toEqual([]);
});

test('NIA: robot, suggestions, retained history, readable sources and responsive layout', async ({ page }) => {
  const fixture = await mockAdmin(page);
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto('/admin/nia');
  await expect(page.getByRole('heading', { name: 'NIA', exact: true })).toBeVisible();
  await expect(page.getByRole('img', { name: 'Robot Songbot, trợ lý NIA' }).first()).toBeVisible();
  await expect(page.getByText('Chưa kết nối AI', { exact: true })).toBeVisible();
  const question = page.getByLabel('Nội dung cần hỗ trợ');
  await expect(page.getByRole('heading',{name:'Cùng NIA giải quyết công việc'})).toBeVisible();
  await page.getByRole('button', { name: /^Tìm thông tin/ }).click();
  await expect(page.getByRole('dialog',{name:'Tra cứu dữ liệu'})).toBeVisible();
  await page.keyboard.press('Escape');
  expect(fixture.calls.filter((call) => call.method === 'POST')).toHaveLength(0);
  await screenshot(page, 'nia-desktop.png');
  const axe = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze();
  expect(axe.violations).toEqual([]);
  await question.fill('Tìm sản phẩm thiết bị');
  await page.getByRole('button', { name: 'Gửi NIA', exact: true }).click();
  await expect(question).toHaveValue('');
  await expect(page.getByText('Đã tìm thấy thiết bị phù hợp trong danh mục Song Thành.')).toBeVisible();
  await page.getByText('Nguồn tham khảo (1)', { exact: true }).click();
  await expect(page.getByRole('link', { name: 'Thiết bị thử giao diện' })).toHaveAttribute('href', /product-groups/);
  await page.getByRole('button', { name: 'Câu trả lời hữu ích', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Đã lưu phản hồi' })).toBeVisible();
  await screenshot(page, 'nia-answer.png');
  await page.reload();
  await expect(page.getByText('Đã tìm thấy thiết bị phù hợp trong danh mục Song Thành.')).toBeVisible();
  await question.fill('Bản nháp');
  await newConversation(page);
  await expect(question).toHaveValue('');
  await page.getByRole('button',{name:'Mở lịch sử trò chuyện',exact:true}).click();
  await page.getByRole('navigation', { name: 'Các cuộc trò chuyện', exact: true }).getByRole('button', { name: 'Tra cứu thiết bị', exact: true }).click();
  await expect(question).toHaveValue('Bản nháp');
  await newConversation(page);
  for (const width of [320, 390, 768, 1024]) {
    await page.setViewportSize({ width, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    const switcher=page.getByRole('button',{name:'Trao đổi',exact:true});if(await switcher.isVisible())await switcher.click();
    await expect(question).toBeVisible();
    if (width === 390) await screenshot(page, 'nia-mobile.png');
  }
  expect(errors).toEqual([]);
  expect(fixture.unexpected).toEqual([]);
});

test('robot launcher moves, reacts and keeps its label clear of the robot on every screen size', async ({ page }) => {
  await mockAdmin(page);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('/admin/access-denied');
  const launcher = page.getByRole('button', { name: 'Mở NIA', exact: true });
  const robot = launcher.locator('[data-state]');
  await expect(robot).not.toHaveAttribute('data-paused', 'true', { timeout: 1500 });
  await expect(robot).toHaveAttribute('data-sprite-ready', 'true');
  const firstFrame = (await robot.screenshot({ animations: 'allow' })).toString('base64');
  await expect.poll(async () => (await robot.screenshot({ animations: 'allow' })).toString('base64'), { timeout: 5000 }).not.toBe(firstFrame);
  await launcher.hover();
  await expect(robot).toHaveAttribute('data-state', 'happy');
  for (const width of [320, 390, 1440]) {
    await page.setViewportSize({ width, height: 844 });
    const robotBox = (await robot.boundingBox())!;
    const labelBox = (await launcher.getByText('NIA', { exact: true }).boundingBox())!;
    expect(labelBox.y).toBeGreaterThanOrEqual(robotBox.y + robotBox.height + 4);
    expect(labelBox.y + labelBox.height).toBeLessThanOrEqual(836);
  }
  await mkdir(artifacts, { recursive: true });
  await launcher.screenshot({ path: path.join(artifacts, 'nia-robot-launcher.png') });
});

test('robot launcher: quick chat fits small screens, Escape restores focus, reduced motion stays static', async ({ page }) => {
  const fixture = await mockAdmin(page);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/admin/access-denied');
  const launcher = page.getByRole('button', { name: 'Mở NIA', exact: true });
  await expect(launcher.locator('img')).toBeVisible();
  await launcher.click();await enterChat(page);
  const dialog = page.getByRole('dialog', { name: 'NIA hỗ trợ nhanh' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('img', { name: 'Robot Songbot, trợ lý NIA' })).toHaveAttribute('data-static', 'true');
  await expect(dialog.locator('canvas')).toHaveCount(0);
  await screenshot(page, 'nia-quick-mobile.png');
  for (const viewport of [{ width: 320, height: 700 }, { width: 390, height: 560 }, { width: 768, height: 800 }, { width: 1440, height: 900 }]) {
    await page.setViewportSize(viewport);
    const bounds = await dialog.boundingBox();
    expect(bounds!.x).toBeGreaterThanOrEqual(0);
    expect(bounds!.y).toBeGreaterThanOrEqual(0);
    expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(viewport.width);
    const send = await dialog.getByRole('button', { name: 'Gửi NIA', exact: true }).boundingBox();
    expect(send!.y + send!.height).toBeLessThanOrEqual(bounds!.y + bounds!.height);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(viewport.width);
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await screenshot(page, 'nia-quick-desktop.png');
  const axe = await new AxeBuilder({ page }).include('[role="dialog"]').withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze();
  expect(axe.violations).toEqual([]);
  await dialog.getByLabel('Nội dung cần hỗ trợ').fill('Tìm sản phẩm');
  await dialog.getByRole('button', { name: 'Gửi NIA', exact: true }).click();
  await expect(dialog.getByText('Đã tìm thấy thiết bị phù hợp trong danh mục Song Thành.')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(launcher).toBeFocused();
  await launcher.click();await enterChat(page);
  await dialog.getByRole('button', { name: 'Thêm thao tác', exact: true }).click();
  await expect(dialog.getByRole('link', { name: 'Thư viện tệp', exact: true })).toHaveAttribute('href', '/admin/files');
  await dialog.getByRole('link', { name: 'Mở NIA toàn màn hình' }).click();
  await expect(page).toHaveURL(/\/admin\/nia$/);
  await expect(page.getByText('Đã tìm thấy thiết bị phù hợp trong danh mục Song Thành.')).toBeVisible();
  expect(fixture.unexpected).toEqual([]);
});

test('failed request keeps the draft and retry key; proposals require explicit confirmation', async ({ page }) => {
  const fixture = await mockAdmin(page);
  fixture.failMessages(true);
  await page.goto('/admin/nia');
  const question = page.getByLabel('Nội dung cần hỗ trợ');
  await question.fill('Giữ câu hỏi khi mất kết nối');
  await page.getByRole('button', { name: 'Gửi NIA', exact: true }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'Hệ thống đang gặp lỗi xử lý' })).toBeVisible();
  await expect(question).toHaveValue('Giữ câu hỏi khi mất kết nối');
  fixture.failMessages(false);
  await page.getByRole('button', { name: 'Gửi NIA', exact: true }).click();
  await expect(question).toHaveValue('');
  const sent = fixture.calls.filter((call) => call.path.endsWith('/messages'));
  expect(sent).toHaveLength(2);
  expect(sent[0].body?.request_key).toBe(sent[1].body?.request_key);
  fixture.detail.proposals.push({ id: 'proposal-1', status: 'pending', expires_at: '2030-01-01T00:00:00Z', required_permissions: ['contact_note.create'], spec: { resource: 'contact', target_id: 'contact-1', operation: 'note', value: 'Nội dung mới' }, preview: { field: 'Ghi chú', before: 'Nội dung cũ', after: 'Nội dung mới', warning: 'Thay đổi sẽ được lưu sau khi xác nhận.' } });
  await page.reload();
  const preview = page.getByRole('article', { name: 'Đề xuất thay đổi' });
  await expect(preview.getByRole('heading', { name: 'Xem trước thay đổi' })).toBeVisible();
  expect(fixture.calls.filter((call) => call.path.endsWith('/confirm'))).toHaveLength(0);
  await preview.getByRole('button', { name: 'Xác nhận thay đổi' }).click();
  await expect(preview.getByText('Đã lưu',{exact:true})).toBeVisible();
  expect(fixture.calls.filter((call) => call.path.endsWith('/confirm'))).toHaveLength(1);
  expect(fixture.unexpected).toEqual([]);
});

test('admin fields retain labels and validation without hint paragraphs', async ({ page }) => {
  const fixture = await mockAdmin(page);
  await page.goto('/admin/redirects/new');
  await expect(page.getByLabel('Đường dẫn cũ (nguồn)', { exact: true })).toBeVisible();
  await expect(page.getByText('URL cũ cần chuyển hướng đi.', { exact: false })).toHaveCount(0);
  await expect(page.locator('[id$="-hint"]')).toHaveCount(0);
  const source = page.getByLabel('Đường dẫn cũ (nguồn)', { exact: true });
  await expect(source).toHaveAttribute('aria-required', 'true');
  await screenshot(page, 'admin-fields.png');
  expect(fixture.unexpected).toEqual([]);
});

test('login returns to NIA and logout removes the session', async ({ page }) => {
  const fixture = await mockAdmin(page);
  await page.route('https://www.google.com/recaptcha/**', (route) => route.fulfill({
    contentType: 'application/javascript',
    body: 'window.grecaptcha = { ready: callback => callback(), execute: () => Promise.resolve("interface-recaptcha") };'
  }));
  await page.route('**/auth/login', (route) => route.fulfill({ json: { ok: true, data: {
    access_token: auth.accessToken, refresh_token: auth.refreshToken, user: auth.user, roles: auth.roles, permissions: auth.permissions
  } } }));
  await page.goto('/admin/login?returnTo=%2Fnia');
  await page.getByLabel('Email').fill(auth.user.email);
  await page.getByLabel('Mật khẩu', { exact: true }).fill('interface-password');
  await page.getByRole('button', { name: 'Đăng nhập', exact: true }).click();
  await expect(page).toHaveURL(/\/admin\/nia$/);
  await expect(page.getByRole('heading', { name: 'NIA', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Đăng xuất', exact: true }).click();
  await expect(page).toHaveURL(/\/admin\/login$/);
  expect(await page.evaluate(() => sessionStorage.getItem('song-thanh-admin-auth'))).toBeNull();
  expect(fixture.calls.filter((call) => call.path === '/auth/logout')).toHaveLength(1);
  expect(fixture.unexpected).toEqual([]);
});

test('revoked and expired sessions return to login without exposing NIA', async ({ page }) => {
  await mockAdmin(page);
  let status = 403;
  await page.route('**/auth/me', (route) => route.fulfill({ status, json: { ok: false, error: { code: 'AUTH_EXPIRED' } } }));
  await page.route('**/auth/refresh', (route) => route.fulfill({ status: 401, json: { ok: false, error: { code: 'AUTH_EXPIRED' } } }));
  for (status of [403, 401]) {
    await page.goto('/admin/nia');
    await expect(page).toHaveURL(/\/admin\/login\?returnTo=/);
    await expect(page.getByRole('heading', { name: 'Đăng nhập quản trị' })).toBeVisible();
    await expect(page.getByRole('region', { name: 'Không gian NIA' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Mở NIA', exact: true })).toHaveCount(0);
  }
});

test('verification outage offers retry; permission changes remove assistant access', async ({ page }) => {
  await mockAdmin(page);
  let available = false;
  let permissions = auth.permissions;
  await page.route('**/auth/me', (route) => available
    ? route.fulfill({ json: { ok: true, data: { user: auth.user, roles: auth.roles, permissions } } })
    : route.fulfill({ status: 503, json: { ok: false, error: { code: 'TEST_OFFLINE' } } }));
  await page.goto('/admin/nia');
  await expect(page.getByRole('heading', { name: 'Chưa thể xác minh quyền truy cập' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Không gian NIA' })).toHaveCount(0);
  available = true;
  await page.getByRole('button', { name: 'Thử lại', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'NIA', exact: true })).toBeVisible();
  permissions = auth.permissions.filter((permission) => permission !== 'ai.use');
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(page.getByRole('heading', { name: 'Không đủ quyền truy cập' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Không gian NIA' })).toHaveCount(0);
});

test('NIA keeps the composer in view, supports Enter and Shift+Enter, and scrolls long history', async ({ page }) => {
  const fixture = await mockAdmin(page);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/admin/nia');
  await expect(page.getByRole('heading',{name:'Cùng NIA giải quyết công việc'})).toBeVisible();
  await page.getByRole('button',{name:'Trao đổi',exact:true}).click();
  const transcript = page.getByLabel('Lịch sử công việc');
  const question = page.getByLabel('Nội dung cần hỗ trợ');
  const send = page.getByRole('button', { name: 'Gửi NIA', exact: true });
  const transcriptBox = (await transcript.boundingBox())!;
  expect(transcriptBox.height).toBeGreaterThan(200);
  expect((await send.boundingBox())!.y + (await send.boundingBox())!.height).toBeLessThanOrEqual(844);
  await screenshot(page, 'nia-mobile-composer.png');
  await question.fill('Dòng thứ nhất');
  await question.press('Shift+Enter');
  await question.pressSequentially('Dòng thứ hai');
  await expect(question).toHaveValue('Dòng thứ nhất\nDòng thứ hai');
  expect(fixture.calls.filter((call) => call.path.endsWith('/messages'))).toHaveLength(0);
  await question.press('Enter');
  await expect(question).toHaveValue('');
  await expect.poll(() => fixture.calls.filter((call) => call.path.endsWith('/messages')).length).toBe(1);
  await expect(page.getByText('Đã tìm thấy thiết bị phù hợp trong danh mục Song Thành.')).toBeVisible();
  const original = fixture.detail.workflows[0];
  fixture.detail.workflows = Array.from({ length: 12 }, (_, index) => ({ ...original, id: `history-${index}`, question: `Câu hỏi ${index + 1}`, result: { kind: 'source', answer: `Nội dung trao đổi ${index + 1}. ` + 'Thông tin theo nguồn được cấp quyền. '.repeat(8), source_ids: [] } }));
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.reload();
  await expect(transcript.getByText('Câu hỏi 12', { exact: true })).toBeVisible();
  expect(await transcript.evaluate((element) => element.scrollHeight > element.clientHeight)).toBe(true);
  expect((await send.boundingBox())!.y + (await send.boundingBox())!.height).toBeLessThanOrEqual(900);
  await screenshot(page, 'nia-long-conversation.png');
  await openNiaAction(page, 'Tra cứu');
  await expect(page.getByLabel('Bạn muốn tìm gì?', { exact: true })).toBeVisible();
  expect((await send.boundingBox())!.y + (await send.boundingBox())!.height).toBeLessThanOrEqual(900);
});

test('closing quick chat preserves an unsent draft without sending it', async ({ page }) => {
  const fixture = await mockAdmin(page);
  await page.goto('/admin/access-denied');
  const launcher = page.getByRole('button', { name: 'Mở NIA', exact: true });
  await launcher.click();await enterChat(page);
  const dialog = page.getByRole('dialog', { name: 'NIA hỗ trợ nhanh' });
  await dialog.getByLabel('Nội dung cần hỗ trợ').fill('Bản nháp đang nhập');
  await dialog.getByRole('button', { name: 'Đóng NIA', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await launcher.click();await enterChat(page);
  await expect(dialog.getByLabel('Nội dung cần hỗ trợ')).toBeFocused();
  await expect(dialog.getByLabel('Nội dung cần hỗ trợ')).toHaveValue('Bản nháp đang nhập');
  await dialog.getByRole('button', { name: 'Thêm thao tác', exact: true }).click();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Thêm thao tác', exact: true })).toBeFocused();
  await dialog.getByRole('button', { name: 'Thêm thao tác', exact: true }).click();
  await expect(dialog.getByRole('link', { name: 'Thư viện tệp', exact: true })).toHaveAttribute('href', '/admin/files');
  await dialog.getByRole('link', { name: 'Mở NIA toàn màn hình' }).click();
  await expect(page).toHaveURL(/\/admin\/nia$/);
  await expect(page.getByLabel('Nội dung cần hỗ trợ')).toHaveValue('Bản nháp đang nhập');
  await page.getByLabel('Nội dung cần hỗ trợ').fill('Bản nháp từ trang đầy đủ');
  await page.goto('/admin/access-denied');
  await launcher.click();await enterChat(page);
  await expect(dialog.getByLabel('Nội dung cần hỗ trợ')).toHaveValue('Bản nháp từ trang đầy đủ');
  expect(fixture.calls.filter((call) => call.method === 'POST')).toHaveLength(0);
});

test('successful retries collapse old failures while unresolved requests remain visible', async ({ page }) => {
  const fixture = await mockAdmin(page);
  await page.goto('/admin/nia');
  await page.getByLabel('Nội dung cần hỗ trợ').fill('Tìm thiết bị');
  await page.getByRole('button', { name: 'Gửi NIA', exact: true }).click();
  await expect(page.getByLabel('Nội dung cần hỗ trợ')).toHaveValue('');
  const success = fixture.detail.workflows[0];
  fixture.detail.workflows = [
    { ...success, id: 'retry-1', status: 'failed', result: null, evidence: [], error_code: 'AI_MALFORMED' },
    { ...success, id: 'retry-2', status: 'failed', result: null, evidence: [], error_code: 'AI_TIMEOUT' },
    success,
    { ...success, id: 'unresolved', question: 'Một việc khác', status: 'failed', result: null, evidence: [], error_code: 'AI_TIMEOUT' }
  ];
  await page.reload();
  const transcript = page.getByLabel('Lịch sử công việc');
  await expect(transcript.getByRole('article')).toHaveCount(2);
  await expect(transcript.getByRole('alert')).toHaveCount(1);
  await expect(transcript.getByText('Dịch vụ AI trả về phản hồi chưa đọc được. Tiến độ đã lưu được giữ lại; chọn Tiếp tục công việc để thử lại từ phần đang làm.')).not.toBeVisible();
  await transcript.getByText('2 lần thử trước', { exact: true }).click();
  await expect(transcript.getByText('Dịch vụ AI trả về phản hồi chưa đọc được. Tiến độ đã lưu được giữ lại; chọn Tiếp tục công việc để thử lại từ phần đang làm.')).toBeVisible();
  await newConversation(page);
  await expect.poll(() => transcript.evaluate((element) => element.scrollTop)).toBe(0);
});

test('priority lookup shows readable work counts and valid record destinations', async ({ page }) => {
  const fixture = await mockAdmin(page);
  await page.goto('/admin/nia');
  await openNiaAction(page, 'Tra cứu');
  const lookup = page.getByRole('dialog', { name: 'Tra cứu dữ liệu', exact: true });
  await lookup.getByLabel('Bạn muốn tìm gì?').selectOption('operations_overview');
  await expect(lookup.getByLabel('Từ khóa', { exact: true })).toHaveCount(0);
  await lookup.getByRole('button', { name: 'Tra cứu', exact: true }).click();
  await page.getByText('Nguồn tham khảo (1)', { exact: true }).click();
  await expect(page.getByRole('navigation', { name: 'Góc nhìn công việc NIA' }).getByRole('link', { name: 'Việc của tôi 2' })).toHaveAttribute('href', '/admin/work?view=mine');
  await expect(page.getByRole('link', { name: 'Tài liệu thiết bị tháng 12', exact: true })).toHaveAttribute('href', '/admin/media?batch_id=84000000-0000-4000-8000-000000000001');
  await expect(page.getByRole('link', { name: 'Đường dẫn không hợp lệ', exact: true })).toHaveCount(0);
  await expect(page.getByLabel('Lịch sử công việc')).not.toContainText('84000000-0000');
  expect(fixture.calls.find((call) => call.body?.name === 'operations_overview')?.body?.arguments).toEqual({});
  expect(fixture.unexpected).toEqual([]);
});

test('guided lookup and editing use names, show a clear preview and only save after confirmation', async ({ page }) => {
  const fixture = await mockAdmin(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/admin/nia');
  await expect(page.getByText('Chưa kết nối AI', { exact: true })).toBeVisible();
  await expect(page.locator('select')).toHaveCount(0);
  await expect(page.getByLabel(/^ID /)).toHaveCount(0);
  await openNiaAction(page, 'Tra cứu');
  const lookup = page.getByRole('dialog', { name: 'Tra cứu dữ liệu', exact: true });
  await lookup.getByLabel('Bạn muốn tìm gì?').selectOption('contact_search');
  await lookup.getByLabel('Từ khóa', { exact: true }).fill('Khách hàng');
  await lookup.getByRole('button', { name: 'Tra cứu', exact: true }).click();
  await expect(lookup).toHaveCount(0);
  await expect(page.getByText('Đã tìm thấy liên hệ phù hợp.')).toBeVisible();
  await expect(page.getByLabel('Lịch sử công việc')).not.toContainText('contact_search');
  await page.getByText('Nguồn tham khảo (1)', { exact: true }).click();
  await expect(page.getByRole('link', { name: 'Khách hàng cần tư vấn', exact: true })).toHaveAttribute('href', '/admin/contacts/83000000-0000-4000-8000-000000000001');
  await page.getByRole('button', { name: 'Cập nhật Khách hàng cần tư vấn', exact: true }).click();
  const editor = page.getByRole('dialog', { name: 'Soạn thay đổi', exact: true });
  await expect(editor.getByText('Khách hàng cần tư vấn', { exact: true })).toBeVisible();
  await expect(editor.getByLabel(/^ID /)).toHaveCount(0);
  await editor.getByLabel('Nội dung mới', { exact: true }).fill('Khách cần tư vấn thiết bị vào chiều mai.');
  await editor.getByRole('button', { name: 'Xem trước thay đổi', exact: true }).click();
  const preview = page.getByRole('article', { name: 'Đề xuất thay đổi' });
  await expect(preview.getByText('Khách hàng cần tư vấn', { exact: true })).toBeVisible();
  await expect(preview.getByText('Khách cần tư vấn thiết bị vào chiều mai.', { exact: true })).toBeVisible();
  expect(fixture.calls.filter((call) => call.path.endsWith('/confirm'))).toHaveLength(0);
  await screenshot(page, 'nia-guided-preview.png');
  const accessibility = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze();
  expect(accessibility.violations).toEqual([]);
  await preview.getByRole('button', { name: 'Xác nhận thay đổi', exact: true }).click();
  await expect(preview.getByText('Đã lưu', { exact: true })).toBeVisible();
  expect(fixture.calls.filter((call) => call.path.endsWith('/confirm'))).toHaveLength(1);
  expect(fixture.calls.some((call) => ['PUT', 'DELETE'].includes(call.method))).toBe(false);
  expect(fixture.unexpected).toEqual([]);
});

test('record selection searches by a name and mobile lookup stays keyboard accessible', async ({ page }) => {
  await mockAdmin(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/admin/nia');
  await openNiaAction(page, 'Cập nhật');
  const editor = page.getByRole('dialog', { name: 'Soạn thay đổi', exact: true });
  await editor.getByLabel('Liên hệ', { exact: true }).fill('Khách hàng');
  await editor.getByRole('button', { name: /Khách hàng cần tư vấn/ }).click();
  await expect(editor.getByText('Khách hàng cần tư vấn', { exact: true })).toBeVisible();
  await expect(editor.getByLabel('Nội dung mới', { exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await screenshot(page, 'nia-mobile-edit.png');
  const accessibility = await new AxeBuilder({ page }).include('[role="dialog"]').withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze();
  expect(accessibility.violations).toEqual([]);
  await editor.getByRole('button', { name: 'Chọn mục khác', exact: true }).click();
  await expect(editor.getByRole('searchbox')).toBeFocused();
  await editor.getByRole('button', { name: /Khách hàng cần tư vấn/ }).click();
  await page.keyboard.press('Escape');
  await expect(editor).toHaveCount(0);
  await expect(page.getByLabel('Nội dung cần hỗ trợ')).toBeFocused();
});

test('read-only assistant access excludes editing and unauthorized categories', async ({ page }) => {
  await mockAdmin(page, ['ai.use', 'contact.read']);
  await page.goto('/admin/nia');
  await page.getByRole('button', { name: 'Thêm thao tác', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Cập nhật', exact: true })).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Thư viện tệp', exact: true })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Tìm sản phẩm', exact: true })).toHaveCount(0);
  await openNiaAction(page, 'Tra cứu');
  const lookup = page.getByRole('dialog', { name: 'Tra cứu dữ liệu', exact: true });
  await expect(lookup.getByRole('option', { name: 'Tìm sản phẩm', exact: true })).toHaveCount(0);
  await expect(lookup.getByRole('option', { name: 'Tìm liên hệ', exact: true })).toHaveCount(1);
});

test('status and assignment previews use readable values and cancellation saves nothing', async ({ page }) => {
  const fixture = await mockAdmin(page, [...auth.permissions, 'contact.assign', 'contact.update_status']);
  await page.goto('/admin/nia');
  for (const operation of ['status', 'assignment']) {
    await openNiaAction(page, 'Cập nhật');
    const editor = page.getByRole('dialog', { name: 'Soạn thay đổi' });
    if (operation === 'status') {
      await editor.getByLabel('Liên hệ', { exact: true }).fill('Khách hàng');
      await editor.getByRole('button', { name: /Khách hàng cần tư vấn/ }).click();
    }
    await editor.getByLabel('Thay đổi cần thực hiện').selectOption(operation);
    if (operation === 'assignment') {
      const people = editor.getByLabel('Người phụ trách', { exact: true });
      await expect(people).toBeEnabled();
      await people.selectOption({ label: 'Nhân viên Song Thành' });
    } else await editor.getByLabel('Nội dung mới', { exact: true }).selectOption('in_progress');
    await editor.getByRole('button', { name: 'Xem trước thay đổi', exact: true }).click();
    const preview = page.getByRole('article', { name: 'Đề xuất thay đổi' }).last();
    await expect(preview).toContainText('Khách hàng cần tư vấn');
    await expect(preview).toContainText(operation === 'assignment' ? 'Nhân viên Song Thành' : 'Đang xử lý');
    await expect(preview).not.toContainText('in_progress');
    await preview.getByRole('button', { name: 'Hủy đề xuất', exact: true }).click();
    await expect(preview).toContainText('Đã hủy');
  }
  expect(fixture.calls.filter((call) => call.path.endsWith('/confirm'))).toHaveLength(0);
  expect(fixture.calls.some((call) => ['PUT', 'DELETE'].includes(call.method))).toBe(false);
  expect(fixture.unexpected).toEqual([]);
});

test('reopening quick chat refreshes the configured AI mode and labels old trial replies', async ({ page }) => {
  const fixture = await mockAdmin(page);
  fixture.detail.workflows.push({ id: 'old-trial', question: 'Lời chào cũ', status: 'completed', error_code: null, needs_refresh: false, result: { kind: 'draft', answer: 'Mock NIA đã đọc dữ liệu qua công cụ được cấp quyền.', source_ids: [] }, evidence: [], steps: [] });
  fixture.detail.workflows.push({ id: 'old-failure', question: 'Yêu cầu trước đó', status: 'failed', error_code: 'AI_MALFORMED', needs_refresh: false, result: null, evidence: [], steps: [] });
  await page.goto('/admin/access-denied');
  const launcher = page.getByRole('button', { name: 'Mở NIA', exact: true });
  await launcher.click();await enterChat(page);
  const dialog = page.getByRole('dialog', { name: 'NIA hỗ trợ nhanh' });
  await expect(dialog.getByText('Chưa kết nối AI', { exact: true })).toBeVisible();
  await dialog.getByLabel('Nội dung cần hỗ trợ').fill('Chào NIA');
  await dialog.getByRole('button', { name: 'Gửi NIA', exact: true }).click();
  await expect(dialog.getByLabel('Nội dung cần hỗ trợ')).toHaveValue('');
  await expect(dialog.getByText('Phản hồi thử nghiệm', { exact: true })).toHaveCount(1);
  await expect(dialog.getByRole('alert')).toContainText('Dịch vụ AI trả về phản hồi chưa đọc được');
  await expect(dialog).not.toContainText('AI_MALFORMED');
  await dialog.getByRole('button', { name: 'Đóng NIA', exact: true }).click();
  fixture.useLive();
  await launcher.click();await enterChat(page);
  await expect(dialog.getByText('Sẵn sàng', { exact: true })).toBeVisible();
  await expect(dialog.getByText('Chưa kết nối AI', { exact: true })).toHaveCount(0);
  await expect(dialog.locator('img')).toHaveCount(1);
  expect(fixture.unexpected).toEqual([]);
});

test('reopening quick chat restores the latest answer and keeps a long unsent draft', async ({ page }) => {
  const fixture = await mockAdmin(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/admin/access-denied');
  const launcher = page.getByRole('button', { name: 'Mở NIA', exact: true });
  await launcher.click();await enterChat(page);
  const dialog = page.getByRole('dialog', { name: 'NIA hỗ trợ nhanh' });
  await dialog.getByLabel('Nội dung cần hỗ trợ').fill('Câu hỏi đầu tiên');
  await dialog.getByRole('button', { name: 'Gửi NIA', exact: true }).click();
  await expect(dialog.getByLabel('Nội dung cần hỗ trợ')).toHaveValue('');
  const original = fixture.detail.workflows[0];
  for (let index = 1; index <= 10; index++) fixture.detail.workflows.push({ ...original, id: `history-${index}`, question: `Câu hỏi ${index}`, result: { kind: 'draft', answer: `Câu trả lời ${index}. ${'Nội dung tra cứu có nguồn rõ ràng. '.repeat(8)}`, source_ids: [] }, evidence: [], steps: [] });
  await page.reload();
  await launcher.click();await enterChat(page);
  const transcript = dialog.getByLabel('Lịch sử công việc');
  await expect(transcript.getByText('Câu hỏi 10', { exact: true })).toBeVisible();
  const draft = 'Nội dung chưa gửi. '.repeat(25);
  await dialog.getByLabel('Nội dung cần hỗ trợ').fill(draft);
  await transcript.evaluate((element) => { element.scrollTop = 0; });
  await dialog.getByRole('button', { name: 'Đóng NIA', exact: true }).click();
  await launcher.click();await enterChat(page);
  await expect(dialog.getByLabel('Nội dung cần hỗ trợ')).toHaveValue(draft);
  await expect.poll(() => transcript.evaluate((element) => element.scrollHeight - element.clientHeight - element.scrollTop)).toBeLessThan(8);
  await screenshot(page, 'nia-quick-latest.png');
  expect(fixture.calls.filter((call) => call.path.endsWith('/messages'))).toHaveLength(1);
});

for (const mode of ['super', 'editor', 'stale'] as const) {
  test(`NIA publication follows an explicit confirmation and current authority: ${mode}`, async ({ page }) => {
    const fixture = await mockAdmin(page, [...auth.permissions, 'product_group.update'], [mode === 'editor' ? 'product_admin' : 'super_admin']);
    const productId = '82000000-0000-4000-8000-000000000001';
    const revisionId = '85000000-0000-4000-8000-000000000001';
    const mutations: string[] = [];
    await page.route(`**/song-thanh/product-groups/${productId}`, (route) => route.fulfill({ json: { ok: true, data: { product_group: { id: productId, name: 'Ổ cắm máy tính', review_status: 'approved', publish_status: 'published' } } } }));
    await page.route('**/nia/actions/product-proposal/confirm', async (route) => {
      mutations.push('confirm');
      fixture.detail.proposals[0].status = 'completed';
      fixture.detail.proposals[0].result = { state: 'pending_review', revision_id: revisionId, product_group_id: productId, review_status: 'pending_review' };
      await route.fulfill({ json: { ok: true, data: { result: fixture.detail.proposals[0].result } } });
    });
    await page.route(`**/product-groups/${productId}/revisions/${revisionId}/decision`, async (route) => {
      mutations.push('publish');
      if (mode === 'stale') return route.fulfill({ status: 409, json: { ok: false, error: { code: 'PRODUCT_REVISION_STALE', message: 'Source changed' } } });
      fixture.detail.proposals[0].result!.review_status = 'published';
      await route.fulfill({ json: { ok: true, data: { revision: { status: 'published' } } } });
    });
    await page.goto('/admin/nia');
    await page.getByLabel('Nội dung cần hỗ trợ').fill('Xem nội dung');
    await page.getByRole('button', { name: 'Gửi NIA', exact: true }).click();
    await expect(page.getByText('Đã tìm thấy thiết bị phù hợp trong danh mục Song Thành.')).toBeVisible();
    fixture.detail.proposals.push({ id: 'product-proposal', status: 'pending', expires_at: '2030-01-01T00:00:00Z', required_permissions: ['product_group.read', 'product_group.update'], spec: { resource: 'product', target_id: productId, operation: 'description', value: 'Nội dung đã kiểm tra' }, preview: { field: 'short_description', before: 'Nội dung cũ', after: 'Nội dung đã kiểm tra', warning: 'Chỉ lưu bản sửa chờ duyệt.' } });
    await page.reload();
    const proposal = page.getByRole('article', { name: 'Đề xuất thay đổi' });
    expect(mutations).toEqual([]);
    await proposal.getByRole('button', { name: mode === 'editor' ? 'Xác nhận thay đổi' : 'Xác nhận và công bố', exact: true }).click();
    if (mode === 'editor') {
      await expect(proposal).toContainText('Đã gửi bản sửa chờ Super Admin duyệt.');
      expect(mutations).toEqual(['confirm']);
      await expect(proposal.getByRole('button', { name: 'Công bố bản sửa', exact: true })).toHaveCount(0);
    } else if (mode === 'stale') {
      await expect(page.getByRole('alert').filter({ hasText: 'Bản đang công bố đã thay đổi' })).toBeVisible();
      await expect(proposal).toContainText('Bản sửa chưa công bố.');
      await expect(proposal.getByRole('button', { name: 'Công bố bản sửa', exact: true })).toBeVisible();
      await expect(proposal.getByRole('alert')).toContainText('Bản sửa đã lưu, nhưng chưa công bố.');
      await expect(proposal.getByRole('link',{name:'Công bố hàng loạt'})).toHaveCount(0);
      expect(mutations).toEqual(['confirm', 'publish']);
    } else {
      await expect(proposal).toContainText('Bản sửa đã được công bố.');
      await expect(proposal.getByRole('button', { name: 'Công bố bản sửa', exact: true })).toHaveCount(0);
      expect(mutations).toEqual(['confirm', 'publish']);
    }
    expect(fixture.unexpected).toEqual([]);
  });
}


test('retrying a failed message preserves a different draft and media is reachable beside the composer', async ({ page }) => {
  const f = await mockAdmin(page, [...auth.permissions, 'product_variant.read']);
  f.finishMessagesAs('failed');
  await page.goto('/admin/nia');
  const input = page.getByLabel('Nội dung cần hỗ trợ');
  await input.fill('Câu cần thử lại');
  await page.getByRole('button', { name: 'Gửi NIA', exact: true }).click();
  await expect(input).toHaveValue('');
  await input.fill('Bản nháp câu hỏi tiếp theo');
  f.finishMessagesAs('completed');
  await page.getByRole('button', { name: 'Gửi lại câu này', exact: true }).click();
  await expect(page.getByText('Đã tìm thấy thiết bị phù hợp trong danh mục Song Thành.')).toBeVisible();
  await expect(input).toHaveValue('Bản nháp câu hỏi tiếp theo');
  const media = page.getByRole('link', { name: 'Xử lý ảnh và PDF', exact: true });
  await expect(media).toBeVisible();
  await expect(media).toHaveAttribute('href', '/admin/media');
  expect(f.calls.filter(call => call.path.endsWith('/messages')).map(call => call.body?.question)).toEqual(['Câu cần thử lại', 'Câu cần thử lại']);
});

test('reading earlier messages keeps its scroll position and the latest-message button returns to the answer', async ({ page }) => {
  const f = await mockAdmin(page);
  await page.goto('/admin/nia');
  await page.getByLabel('Nội dung cần hỗ trợ').fill('Mở hội thoại');
  await page.getByRole('button', { name: 'Gửi NIA', exact: true }).click();
  await expect(page.getByText('Đã tìm thấy thiết bị phù hợp trong danh mục Song Thành.')).toBeVisible();
  const first = f.detail.workflows[0];
  for (let i = 1; i <= 12; i++) f.detail.workflows.push({ ...first, id: `scroll-${i}`, question: `Câu hỏi ${i}`, result: { kind: 'draft', answer: `Kết quả ${i}. ${'Nội dung có nguồn. '.repeat(30)}`, source_ids: [] }, evidence: [], steps: [] });
  await page.reload();
  const transcript = page.getByLabel('Lịch sử công việc');
  await expect.poll(() => transcript.evaluate(el => el.scrollHeight - el.clientHeight - el.scrollTop)).toBeLessThan(8);
  await transcript.evaluate(el => { el.scrollTop = 0; });
  const latest = page.getByRole('button', { name: 'Tin nhắn mới nhất', exact: true });
  await expect(latest).toBeVisible();
  await expect.poll(() => transcript.evaluate(el => el.scrollTop)).toBe(0);
  await latest.click();
  await expect.poll(() => transcript.evaluate(el => el.scrollHeight - el.clientHeight - el.scrollTop)).toBeLessThan(8);
});


test('retrying a media question keeps its original batch after switching to a different batch', async ({ page }) => {
  const f = await mockAdmin(page, [...auth.permissions, 'product_variant.read']);
  const first = '94000000-0000-4000-8000-000000000001', second = '94000000-0000-4000-8000-000000000002';
  f.finishMessagesAs('failed');
  await page.goto(`/admin/nia?media_batch_id=${first}`);
  await page.getByLabel('Nội dung cần hỗ trợ').fill('Những ảnh này cần xử lý gì?');
  await page.getByRole('button', { name: 'Gửi NIA', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Gửi lại câu này' })).toBeEnabled();
  await page.goto(`/admin/nia?media_batch_id=${second}`);
  f.finishMessagesAs('completed');
  await page.getByRole('button', { name: 'Gửi lại câu này' }).click();
  await expect.poll(() => f.calls.filter(call => call.path.endsWith('/messages')).length).toBe(2);
  expect(f.calls.filter(call => call.path.endsWith('/messages')).at(-1)?.body?.context).toEqual({ resource: 'media', id: first });
});

test('assistant opens on actionable work, keeps conversation optional, and adapts to a phone without stacking long panels',async({page})=>{
 const f=await mockAdmin(page,[...auth.permissions,'product_variant.read']);await page.route('**/operations/overview',route=>route.fulfill({json:{ok:true,data:{counts:{mine:1,available:0,blocked:1,due:0,open:1},capabilities:['media'],as_of:new Date().toISOString(),attention:[{source_module:'media',source_record_id:'84000000-0000-4000-8000-000000000001',title:'Ảnh bộ nguồn 24V',route:'/media?batch_id=84000000-0000-4000-8000-000000000001',work_state:'blocked',blocker_reason:'Có ảnh chưa nhận ra sản phẩm.',due_at:null}]}}}));
 await page.goto('/admin/access-denied');await page.getByRole('button',{name:'Mở NIA',exact:true}).click();const dialog=page.getByRole('dialog',{name:'NIA hỗ trợ nhanh'});await expect(dialog.getByRole('heading',{name:'Cùng NIA giải quyết công việc'})).toBeVisible();await expect(dialog.getByRole('link',{name:'Kiểm tra ảnh và sản phẩm'})).toHaveAttribute('href',/media\?batch_id=/);await expect(dialog.getByLabel('Nội dung cần hỗ trợ')).toHaveCount(0);expect(f.calls.filter(c=>c.method==='POST')).toEqual([]);
 await page.setViewportSize({width:390,height:844});await screenshot(page,'nia-workdesk-mobile.png');await expect(dialog.getByRole('button',{name:'Trao đổi với NIA',exact:true})).toBeInViewport();await dialog.getByRole('button',{name:'Trao đổi với NIA',exact:true}).click();await expect(dialog.getByLabel('Nội dung cần hỗ trợ')).toBeFocused();await dialog.getByLabel('Nội dung cần hỗ trợ').fill('Nội dung đang soạn');await dialog.getByRole('button',{name:'Cùng làm việc',exact:true}).click();await expect(dialog.getByRole('heading',{name:'Cùng NIA giải quyết công việc'})).toBeVisible();await dialog.getByRole('button',{name:/^Trao đổi$/,exact:false}).click();await expect(dialog.getByLabel('Nội dung cần hỗ trợ')).toHaveValue('Nội dung đang soạn');expect(f.calls.filter(c=>c.method==='POST')).toEqual([]);
 await dialog.getByRole('link',{name:'Mở NIA toàn màn hình'}).click();await expect(page.getByRole('navigation',{name:'Chế độ trợ lý'})).toBeVisible();await expect(page.getByRole('heading',{name:'Cùng NIA giải quyết công việc'})).toBeVisible();expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);await screenshot(page,'nia-workdesk-page-mobile.png');
});


test('agent progress resumes on mobile without token details or an intrusive memory form',async({page})=>{
  await page.setViewportSize({width:390,height:844});const fixture=await mockAdmin(page);fixture.useLive();
  await page.goto('/admin/nia');await page.getByRole('navigation',{name:'Chế độ trợ lý',exact:true}).getByRole('button',{name:'Trao đổi',exact:true}).click();await page.getByLabel('Nội dung cần hỗ trợ').fill('Kiểm tra nhóm thiết bị này');await page.getByRole('button',{name:'Gửi NIA',exact:true}).click();
  await expect(page.getByText('Đã tìm thấy thiết bị phù hợp trong danh mục Song Thành.')).toBeVisible();
  const flow=fixture.detail.workflows[0];flow.status='paused';flow.resumable=true;flow.usage={input_tokens:30,output_tokens:10};flow.plan={objective:'Kiểm tra dữ liệu nhóm thiết bị',steps:[{id:'read',title:'Đọc dữ liệu hiện có',status:'completed'},{id:'verify',title:'Đối chiếu nguồn thông số',status:'pending'}],hypotheses:[{question:'Công suất có đúng model không?',status:'unverified'}]};
  await page.reload();await page.getByRole('navigation',{name:'Chế độ trợ lý',exact:true}).getByRole('button',{name:'Trao đổi',exact:true}).click();await page.getByText('Kế hoạch công việc · 1/2 bước',{exact:true}).click();await expect(page.getByText('Đối chiếu nguồn thông số')).toBeVisible();
  await expect(page.getByLabel('Lịch sử công việc')).not.toContainText(/token|usage/i);
  await page.getByRole('button',{name:'Tiếp tục công việc',exact:true}).click();await expect(page.getByRole('button',{name:'Tiếp tục công việc',exact:true})).toHaveCount(0);
  expect(fixture.calls.filter(call=>call.path.endsWith('/resume'))).toHaveLength(1);
  await page.screenshot({path:'../tmp/nia-qa/nia-agent-mobile.png',fullPage:true});
  await expect(page.getByRole('button',{name:'Lưu ghi nhớ riêng',exact:true})).toHaveCount(0);
  await expect(page.getByLabel('Tiêu đề ghi nhớ')).toHaveCount(0);
  await page.getByRole('button',{name:'Thêm thao tác',exact:true}).click();await page.getByRole('button',{name:'Ghi nhớ của tôi',exact:true}).click();
  const dialog=page.getByRole('dialog',{name:'Ghi nhớ của tôi',exact:true});await expect(dialog.getByText('Chưa có ghi nhớ còn hiệu lực trong quyền hiện tại.')).toBeVisible();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);expect(fixture.unexpected).toEqual([]);
});


test('empty searches and media sources stay readable without raw payloads on mobile',async({page})=>{
  await page.setViewportSize({width:390,height:844});
  const fixture=await mockAdmin(page);fixture.useLive();
  await page.goto('/admin/nia');
  await page.getByRole('navigation',{name:'Chế độ trợ lý',exact:true}).getByRole('button',{name:'Trao đổi',exact:true}).click();
  await page.getByLabel('Nội dung cần hỗ trợ').fill('Kiểm tra phần còn thiếu');await page.getByRole('button',{name:'Gửi NIA',exact:true}).click();
  await expect(page.getByText('Đã tìm thấy thiết bị phù hợp trong danh mục Song Thành.')).toBeVisible();
  fixture.detail.workflows[0].evidence=[
    {evidence_id:'empty-search',tool_name:'product_search',kind:'source',read_at:new Date().toISOString(),required_permissions:['product_group.read'],data:{items:[],pagination:{page:1,page_size:5,total:0},filters:{q:'SCSS'}}},
    {evidence_id:'media-source',tool_name:'media_batch',kind:'source',read_at:new Date().toISOString(),required_permissions:['file.read'],data:{batch:{id:'84000000-0000-4000-8000-000000000001',batch_name:'Ảnh cần xử lý'},counts:{total:18,applied:1,unfinished:17},items:[{id:'85000000-0000-4000-8000-000000000001',original_filename:'01_SCSS.webp',status:'unmatched'}]}}
  ];
  await page.reload();await page.getByRole('navigation',{name:'Chế độ trợ lý',exact:true}).getByRole('button',{name:'Trao đổi',exact:true}).click();
  await page.getByText('Nguồn tham khảo (2)',{exact:true}).click();
  await expect(page.getByText('Không tìm thấy sản phẩm phù hợp với lần tìm này.',{exact:true})).toBeVisible();
  await expect(page.getByText('Đã gán 1/18 tệp · Còn 17 tệp cần xử lý.',{exact:true})).toBeVisible();
  await expect(page.getByRole('region',{name:'Tiếp tục công việc: Ảnh cần xử lý',exact:true}).getByRole('link',{name:'Xem tệp',exact:true})).toHaveAttribute('href','/admin/media?batch_id=84000000-0000-4000-8000-000000000001&item_id=85000000-0000-4000-8000-000000000001');
  await expect(page.getByText('Chưa khớp sản phẩm',{exact:true})).toBeVisible();
  await expect(page.locator('pre')).toHaveCount(0);
  await expect(page.getByText('Chi tiết nguồn',{exact:true})).toHaveCount(0);
  await expect(page.getByLabel('Lịch sử công việc')).not.toContainText(/page_size|pagination|"items"|token|usage/);
  await screenshot(page,'nia-readable-empty-media.png');
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  expect(fixture.unexpected).toEqual([]);
});

test('bulk media explains saved work, duplicate images and individual failures without raw data',async({page})=>{
  const fixture=await mockAdmin(page);fixture.useLive();await page.goto('/admin/nia');
  await page.getByLabel('Nội dung cần hỗ trợ').fill('Làm hết công việc còn lại');await page.getByRole('button',{name:'Gửi NIA',exact:true}).click();
  await expect(page.getByText('Đã tìm thấy thiết bị phù hợp trong danh mục Song Thành.')).toBeVisible();
  fixture.detail.workflows[0].evidence=[{evidence_id:'batch-result',tool_name:'media_apply_matches',kind:'draft',read_at:new Date().toISOString(),required_permissions:['file.read'],data:{batch_id:'84000000-0000-4000-8000-000000000001',processed_now:40,duplicates:40,remaining_eligible:13,needs_information:2,failed_count:1,results:[{filename:'01_TEST.webp',message:'Dữ liệu sản phẩm vừa thay đổi. Hãy đọc lại trước khi gán.'}],missing_examples:[{filename:'01_SCSS.webp',reason:'Cần xác minh mã sản phẩm.'}]}}];
  await page.reload();await page.getByText('Nguồn tham khảo (1)',{exact:true}).click();
  await expect(page.getByText('Đã xử lý 40 tệp trong lượt này; 40 ảnh đã có sẵn, không thêm ảnh lặp.',{exact:true})).toBeVisible();
  await expect(page.getByText('Còn 13 tệp đã khớp có thể làm tiếp · 2 tệp cần xác minh mã.',{exact:true})).toBeVisible();
  await expect(page.getByText('1 tệp chưa lưu được trong lượt này.',{exact:true})).toBeVisible();
  await expect(page.getByText('01_TEST.webp: Dữ liệu sản phẩm vừa thay đổi. Hãy đọc lại trước khi gán.',{exact:true})).toBeVisible();
  await expect(page.locator('pre')).toHaveCount(0);expect(fixture.unexpected).toEqual([]);
  Object.assign(fixture.detail.workflows[0],{status:'paused',error_code:'AI_TOOL_CALL_MISSING',result:null,resumable:true});
  await page.reload();await expect(page.getByText(/Dịch vụ AI chưa trả lời gọi công cụ làm việc/)).toBeVisible();
  await expect(page.getByText(/không cần cấp lại quyền tài khoản/)).toBeVisible();
});

test('multiple model sources render as a readable table within the mobile viewport',async({page})=>{
  const fixture=await mockAdmin(page);fixture.useLive();await page.goto('/admin/nia');
  await page.getByLabel('Nội dung cần hỗ trợ').fill('Tìm nhóm thiết bị');await page.getByRole('button',{name:'Gửi NIA',exact:true}).click();await expect(page.getByText('Đã tìm thấy thiết bị phù hợp trong danh mục Song Thành.')).toBeVisible();
  fixture.detail.workflows[0].evidence[0].data={items:[{id:'82000000-0000-4000-8000-000000000001',name:'Thiết bị thứ nhất',model_code:'QA-100',status:'active'},{id:'82000000-0000-4000-8000-000000000002',name:'Thiết bị thứ hai',model_code:'QA-200',status:'active'}]};
  await page.reload();const sources=page.locator('details').filter({has:page.locator('summary').filter({hasText:/^Nguồn tham khảo/})}).first();await sources.locator('summary').first().click();
  const table=page.getByRole('region',{name:'Danh sách sản phẩm đã đọc',exact:true});await expect(table.getByRole('columnheader',{name:'Mã model',exact:true})).toBeVisible();await expect(table.getByRole('link',{name:'Thiết bị thứ hai',exact:true})).toHaveAttribute('href','/admin/product-groups/82000000-0000-4000-8000-000000000002');
  await page.setViewportSize({width:320,height:844});await page.getByRole('navigation',{name:'Chế độ trợ lý',exact:true}).getByRole('button',{name:'Trao đổi',exact:true}).click();await expect(table).toBeVisible();expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);expect(fixture.unexpected).toEqual([]);
});


test('reopening a running task polls its result without another AI message and still offers pause',async({page})=>{
  const fixture=await mockAdmin(page);fixture.useLive();await page.goto('/admin/nia');await page.getByLabel('Nội dung cần hỗ trợ').fill('Theo dõi nhiệm vụ đã giao');await page.getByRole('button',{name:'Gửi NIA',exact:true}).click();await expect(page.getByText('Đã tìm thấy thiết bị phù hợp trong danh mục Song Thành.')).toBeVisible();
  const flow=fixture.detail.workflows[0];flow.status='running';flow.result=null;await page.reload();await expect(page.getByRole('button',{name:'Tạm dừng công việc',exact:true})).toBeVisible();
  const reads=fixture.calls.filter(call=>call.path.endsWith(`/conversations/${conversationId}`)).length;
  await expect.poll(()=>fixture.calls.filter(call=>call.path.endsWith(`/conversations/${conversationId}`)).length).toBeGreaterThan(reads);
  flow.status='completed';flow.result={kind:'draft',answer:'Nhiệm vụ đã hoàn tất ở backend.',source_ids:[]};await expect(page.getByText('Nhiệm vụ đã hoàn tất ở backend.',{exact:true})).toBeVisible();
  expect(fixture.calls.filter(call=>call.path.endsWith('/messages'))).toHaveLength(1);
  flow.status='running';flow.result=null;await page.reload();await page.getByRole('button',{name:'Tạm dừng công việc',exact:true}).click();await expect(page.getByRole('button',{name:'Tiếp tục công việc',exact:true})).toBeVisible();
  expect(fixture.calls.filter(call=>call.path.endsWith('/pause'))).toHaveLength(1);expect(fixture.unexpected).toEqual([]);
});

test('work guidance explains completion and starts one contextual NIA request without a technical prompt',async({page})=>{
  const errors:string[]=[];page.on('pageerror',cause=>errors.push(cause.message));
  const f=await mockAdmin(page,[...auth.permissions,'product_variant.read']);f.useLive();
  const batchId='82000000-0000-4000-8000-000000000009';
  let done=false;
  await page.route(`**/operations/work/media/${batchId}/guide`,route=>route.fulfill({json:{ok:true,data:{source_module:'media',source_record_id:batchId,title:'Ảnh thiết bị cần kiểm tra',route:`/media?batch_id=${batchId}`,work_state:done?'done':'blocked',blocker_reason:done?null:'Còn 2 ảnh chưa chọn sản phẩm.',steps:['Xem ảnh và đối chiếu mã sản phẩm.','Chọn đúng sản phẩm rồi xem trước.','Áp dụng phần đã chọn.'],completion:'Mọi tệp đã gán hoặc được bỏ qua có chủ đích.',done,progress:{total_files:3,processed_files:done?3:1,skipped_files:0}}}}));
  await page.goto(`/admin/access-denied?work_source=media&work_id=${batchId}`);
  const guide=page.getByRole('region',{name:'Hướng dẫn xử lý công việc',exact:true});
  await expect(guide.getByText('Còn 2 ảnh chưa chọn sản phẩm.')).toBeVisible();
  await guide.getByText('Xem cách xử lý và điều kiện hoàn tất',{exact:true}).click();await expect(guide.getByText('Mọi tệp đã gán hoặc được bỏ qua có chủ đích.',{exact:true})).toBeVisible();
  await guide.getByRole('button',{name:'Nhờ NIA xử lý việc này',exact:true}).click();
  const dialog=page.getByRole('dialog',{name:'NIA hỗ trợ nhanh'});
  await expect(dialog.getByText('Đã tìm thấy thiết bị phù hợp trong danh mục Song Thành.')).toBeVisible();
  const requests=()=>f.calls.filter(call=>call.path.endsWith('/messages'));
  expect(requests()).toHaveLength(1);expect(requests()[0].body?.context).toEqual({resource:'media',id:batchId,work_source:'media',work_id:batchId});
  expect(String(requests()[0].body?.question)).toContain('Kiểm tra các ảnh còn chưa khớp');
  await expect(dialog.getByRole('region',{name:'Công việc NIA đang hỗ trợ'})).toContainText('Ảnh thiết bị cần kiểm tra');
  await expect(dialog.getByLabel('Nội dung cần hỗ trợ')).toHaveValue('');
  await dialog.getByRole('button',{name:'Đóng NIA',exact:true}).click();
  await page.getByRole('button',{name:'Mở NIA',exact:true}).click();
  await expect(dialog.getByText('Đã tìm thấy thiết bị phù hợp trong danh mục Song Thành.')).toBeVisible();
  expect(requests()).toHaveLength(1);
  await dialog.getByRole('button',{name:'Đóng NIA',exact:true}).click();
  done=true;await guide.getByRole('button',{name:'Kiểm tra lại tiến độ',exact:true}).click();
  await expect(guide.getByRole('heading',{name:'Đã xử lý',exact:true})).toBeVisible();await expect(guide.getByRole('button',{name:'Nhờ NIA xử lý việc này',exact:true})).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('different work has its own title, source and progress, and waits for the current task',async({page})=>{
  const f=await mockAdmin(page,[...auth.permissions,'product_variant.read']);f.useLive();f.finishMessagesAs('running');
  await page.goto('/admin/access-denied');
  await page.getByRole('button',{name:'Mở NIA',exact:true}).click();
  await expect(page.getByRole('region',{name:'Không gian NIA',exact:true})).toBeVisible();
  const first={key:'work-one',question:'Kiểm tra các ảnh chưa khớp.',context:{resource:'media',id:'82000000-0000-4000-8000-000000000009',work_source:'media',work_id:'82000000-0000-4000-8000-000000000009'},work:{title:'Ảnh thiết bị cần kiểm tra',source_module:'media',route:'/media?batch_id=82000000-0000-4000-8000-000000000009'}};
  await page.evaluate(request=>window.dispatchEvent(new CustomEvent('nia-work-request',{detail:request})),first);
  const dialog=page.getByRole('dialog',{name:'NIA hỗ trợ nhanh',exact:true});
  await expect(dialog.getByRole('region',{name:'Công việc NIA đang hỗ trợ'})).toContainText(first.work.title);
  await expect(dialog.getByText('Đang kiểm tra những tệp chưa hoàn tất',{exact:true})).toBeVisible();
  await expect(dialog.getByRole('button',{name:'Tạm dừng công việc',exact:true})).toHaveCount(1);
  await expect(dialog.getByRole('button',{name:'Kết thúc yêu cầu',exact:true})).toHaveCount(1);
  await page.setViewportSize({width:390,height:844});
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  await screenshot(page,'nia-current-work-mobile.png');
  const second={key:'work-two',question:'Kiểm tra sản phẩm và thông tin còn thiếu trong báo giá.',context:{resource:'quote',id:'83000000-0000-4000-8000-000000000002',work_source:'quote',work_id:'83000000-0000-4000-8000-000000000002'},work:{title:'Khách cần báo giá',source_module:'quote',route:'/quotes/83000000-0000-4000-8000-000000000002'}};
  await page.evaluate(request=>window.dispatchEvent(new CustomEvent('nia-work-request',{detail:request})),second);
  await expect(dialog.getByText('Tiếp theo: Khách cần báo giá',{exact:true})).toBeVisible();
  expect(f.calls.filter(call=>call.path.endsWith('/messages'))).toHaveLength(1);
  f.finishMessagesAs('completed');
  await dialog.getByRole('button',{name:'Tạm dừng công việc',exact:true}).click();
  await expect(dialog.getByRole('region',{name:'Công việc NIA đang hỗ trợ'})).toContainText(second.work.title);
  await expect.poll(()=>f.calls.filter(call=>call.path.endsWith('/messages')).length).toBe(2);
  const messages=f.calls.filter(call=>call.path.endsWith('/messages'));
  expect(messages).toHaveLength(2);expect(messages[1].body?.context).toEqual(second.context);
  expect(f.calls.filter(call=>call.method==='POST'&&call.path.endsWith('/conversations')).map(call=>call.body?.title)).toEqual([first.work.title,second.work.title]);
  await expect(dialog.getByLabel('Nội dung cần hỗ trợ')).toHaveValue('');expect(f.unexpected).toEqual([]);
});

test('Work Center uses the shared numbered pagination on desktop and compact buttons on mobile',async({page})=>{
  await mockAdmin(page);
  await page.route('**/operations/work?*',route=>{
    const current=Number(new URL(route.request().url()).searchParams.get('page')??1);
    return route.fulfill({json:{ok:true,data:{items:[],capabilities:['contact'],notice:null,pagination:{page:current,page_size:20,total:60}}}});
  });
  await page.goto('/admin/work');
  const pages=page.locator('[data-pagination-pages]');
  await expect(pages.getByRole('button',{name:'1',exact:true})).toHaveAttribute('aria-current','page');
  await pages.getByRole('button',{name:'2',exact:true}).click();
  await expect(pages.getByRole('button',{name:'2',exact:true})).toHaveAttribute('aria-current','page');
  await expect(page.getByText('Hiển thị 21 - 40 của 60 kết quả',{exact:true})).toBeVisible();
  await page.setViewportSize({width:390,height:844});
  const compact=page.locator('[data-pagination-compact]');
  await expect(compact).toBeVisible();await compact.getByRole('button',{name:'Sau',exact:true}).click();
  await expect(compact).toContainText('Trang 3/3');await expect(compact.getByRole('button',{name:'Sau',exact:true})).toBeDisabled();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
});

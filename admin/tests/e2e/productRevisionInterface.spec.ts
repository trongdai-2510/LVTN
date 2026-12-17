import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';

const groupId = '91000000-0000-4000-8000-000000000001';
const secondId = '91000000-0000-4000-8000-000000000002';
const thirdId = '91000000-0000-4000-8000-000000000003';
const revisionId = '92000000-0000-4000-8000-000000000001';
const artifacts = path.resolve(__dirname, '../../tmp/qa-artifacts/interface-previews');
type Draft = { id: string; product_group_id: string; product_name: string; model_code: string | null; change_kind: string; author_name: string; is_stale: boolean; submitted_at: string; status: string; base_snapshot: Record<string, unknown>; patch: Record<string, unknown> };

async function fixture(page: Page, superAdmin = true, withModel = false, singleEmpty=false,inheritedModel=false) {
  const session = { accessToken: 'review-interface', refreshToken: 'review-refresh', user: { id: 'review-user', email: 'review@example.invalid', display_name: 'Super Admin', status: 'active' }, roles: [superAdmin ? 'super_admin' : 'product_admin'], permissions: ['product_group.read', 'product_group.update', 'product_variant.read', 'product_variant.create', 'product_variant.update', 'product_category.read', 'brand.read'] };
  const rootCategory = '93000000-0000-4000-8000-000000000001', category = '93000000-0000-4000-8000-000000000002', brand = '93000000-0000-4000-8000-000000000003';
  const group: Record<string, unknown> = { id: groupId, name: 'Ổ cắm máy tính', slug: 'o-cam-may-tinh', category_level_1_id: rootCategory, category_id: category, brand_id: brand, status: 'active', review_status: 'approved', publish_status: 'published', short_description: 'Thông tin hiện tại', detailed_description: '', thumbnail_file_id: '95000000-0000-4000-8000-000000000001', sort_order: 0, updated_at: '2026-12-06T03:00:00.000Z' };
  const revisions: Draft[] = [
    { id: revisionId, product_group_id: groupId, product_name: 'Ổ cắm máy tính', model_code: null, change_kind: 'product', author_name: 'Super Admin', is_stale: false, submitted_at: '2026-12-06T03:00:00Z', status: 'pending_review', base_snapshot: { name: 'Ổ cắm máy tính' }, patch: { name: 'Ổ cắm máy tính đã chỉnh' } },
    { id: '92000000-0000-4000-8000-000000000002', product_group_id: secondId, product_name: 'Bộ điều khiển đèn', model_code: 'ST-20', change_kind: 'variant.update', author_name: 'Nhân viên sản phẩm', is_stale: false, submitted_at: '2026-12-06T03:10:00Z', status: 'pending_review', base_snapshot: {}, patch: {} },
    { id: '92000000-0000-4000-8000-000000000003', product_group_id: thirdId, product_name: 'Model cần đối chiếu', model_code: 'S18CC31RJ5E', change_kind: 'variant.update', author_name: 'Super Admin', is_stale: true, submitted_at: '2026-12-06T03:20:00Z', status: 'pending_review', base_snapshot: { variant: { id: '94000000-0000-4000-8000-000000000001', variant_name: 'Tên cũ', model_code: 'S18CC31RJ5E' }, rows: [] }, patch: { child_edit: { kind: 'variant.update', variant_id: '94000000-0000-4000-8000-000000000001', values: { variant_name: 'Tên mới' } } } }
  ];
  const writes: Array<{ path: string; body: Record<string, unknown> }> = [], unexpected: string[] = [];
  Object.assign(group,{model_code:inheritedModel?'SCUE2':withModel?'BASE-16A':null,model_code_origin:inheritedModel?'variant':'product',spec_groups:singleEmpty?[]:[{id:'96000000-0000-4000-8000-000000000001',group_name:'Thông số kỹ thuật',items:[{id:'96000000-0000-4000-8000-000000000002',spec_name:'Dòng điện',spec_value:'16 A'}]}],...(singleEmpty?{publish_status:'unpublished'}:{})});
  const model={id:'94000000-0000-4000-8000-000000000002',product_group_id:groupId,variant_name:'Ổ cắm đôi',model_code:'SCUE2',public_price_mode:'contact_for_quote',status:'active',attribute_count:1,attributes:[{attribute_name:'Dòng điện',attribute_value:'16 A'}]};
  const models:Record<string,unknown>[]=withModel?[model]:[];
  let race = false;
  await page.addInitScript((auth) => sessionStorage.setItem('song-thanh-admin-auth', JSON.stringify(auth)), session);
  await page.route('**/*', async (route) => {
    const request = route.request(), url = new URL(request.url());
    if (url.origin === 'http://localhost:3001' && !url.pathname.startsWith('/api/')) return route.continue();
    const pathname = url.pathname.replace(/^\/api/, '');
    const json = (data: unknown) => route.fulfill({ json: { ok: true, data } });
    if (pathname === '/auth/me') return json(session);
    if (pathname === '/public/site-shell') return json({});
    if (pathname === '/admin/variant-attributes/name-suggestions') return json({items:[]});
    if (!pathname.startsWith('/song-thanh/')) { unexpected.push(request.url()); return route.abort(); }
    const body = request.postData() ? request.postDataJSON() : null;
    if (request.method() !== 'GET') writes.push({ path: pathname, body });
    if(pathname==='/song-thanh/product-variants'){
      if(request.method()==='POST'){models.push({...model,...body});return json({product_variant:models.at(-1)});}
      return json({items:models,pagination:{total:models.length,page:1,page_size:100}});
    }
    if(pathname===`/song-thanh/product-variants/${model.id}`)return json({product_variant:models.find(item=>item.id===model.id)});
    if(pathname===`/song-thanh/product-variants/${model.id}/attributes`){
      if(request.method()==='POST')return json({attribute:{id:'new-attribute',...body}});
      return json({items:[{id:'current-attribute',...model.attributes[0]}],edit_fingerprint:'fixture-fingerprint'});
    }
    if (pathname.endsWith('/revisions/pending')) {
      const q = url.searchParams.get('q')?.toLocaleLowerCase() ?? '';
      const items = revisions.filter((item) => item.status === 'pending_review' && item.product_name.toLocaleLowerCase().includes(q));
      return json({ items, pagination: { total: items.length, page: 1, page_size: 20 } });
    }
    if (pathname.endsWith('/decision')) {
      const item = revisions.find((row) => pathname.includes(row.id));
      if (!item) throw new Error('Unexpected revision in fixture');
      if (body?.decision === 'publish' && (item.is_stale || race && item.product_group_id === secondId)) {
        item.is_stale = true;
        return route.fulfill({ status: 409, json: { ok: false, error: { code: 'PRODUCT_REVISION_STALE', message: 'Source changed' } } });
      }
      item.status = body?.decision === 'reject' ? 'rejected' : 'published';
      if (item.product_group_id === groupId && item.status === 'published') Object.assign(group, item.patch, { updated_at: '2026-12-06T04:00:00.000Z' });
      return json({ revision: item });
    }
    if(pathname.endsWith('/resolution')){
      const item=revisions.find(row=>pathname.includes(row.id));if(!item)throw new Error('Missing resolution fixture');
      return json({current_fingerprint:'a'.repeat(64),current_snapshot:{...item.base_snapshot,variant:{...item.base_snapshot.variant as object,variant_name:'Tên đang dùng'}},patch:item.patch,has_changes:true,can_apply:true,message:''});
    }
    if(pathname.endsWith('/resolve')){
      const item=revisions.find(row=>pathname.includes(row.id));if(!item)throw new Error('Missing resolution fixture');
      item.status='rejected';return json({revision:item,message:body.decision==='apply'?'Đã cập nhật lên website và đóng yêu cầu cũ.':'Đã giữ nội dung hiện tại và đóng yêu cầu.'});
    }
    if (pathname.endsWith('/revisions')) return json({ items: revisions.filter((item) => pathname.includes(item.product_group_id)) });
    if (pathname === `/song-thanh/product-groups/${groupId}`) {
      if (request.method() === 'PUT') {
        if(group.publish_status!=='published'){Object.assign(group,body,{updated_at:'2026-12-06T05:00:00.000Z'});return json({product_group:group});}
        const item = { ...revisions[0], id: '92000000-0000-4000-8000-000000000004', status: 'pending_review', is_stale: false, patch: { name: String(body?.name),model_code:body?.model_code,spec_groups:body?.spec_groups } };
        revisions.push(item);
        return json({ product_group: group, revision: item });
      }
      return json({ product_group: group, dependency_counts: { active_variants: models.length, active_specs: (group.spec_groups as Array<{items:unknown[]}>).reduce((sum,row)=>sum+row.items.length,0) }, images: [], technical_documents: [] });
    }
    if (pathname === `/song-thanh/product-groups/${thirdId}`) return json({ product_group: { ...group, id: thirdId, name: 'Model cần đối chiếu' }, dependency_counts: { active_variants: 1, active_specs: 1 }, images: [] });
    if (pathname.endsWith('/product-categories')) return json({ items: [{ id: rootCategory, name: 'Thiết bị điện', level: 1, parent_id: null, status: 'active' }, { id: category, name: 'Ổ cắm', level: 2, parent_id: rootCategory, status: 'active' }], pagination: { total: 2, page: 1, page_size: 100 } });
    if (pathname.endsWith('/brands')) return json({ items: [{ id: brand, name: 'Song Thành', status: 'active' }], pagination: { total: 1, page: 1, page_size: 100 } });
    if (request.method() !== 'GET') { unexpected.push(`${request.method()} ${pathname}`); return route.abort(); }
    return json({ items: [], total: 0, unread_count: 0, pagination: { total: 0, page: 1, page_size: 20 } });
  });
  return { writes, unexpected, revisions, changeDuringReview: () => { race = true; } };
}

test('bulk publication requires confirmation, excludes stale drafts and reports a concurrent change per record', async ({ page }) => {
  const api = await fixture(page);
  api.changeDuringReview();
  await page.goto('/admin/product-revisions');
  await expect(page.getByRole('heading', { name: 'Thay đổi cần xử lý' })).toBeVisible();
  await expect(page.getByLabel('Chọn bản sửa 3: Model cần đối chiếu')).toBeDisabled();
  await page.getByLabel('Chọn các thay đổi có thể áp dụng').check();
  await page.getByRole('button', { name: 'Áp dụng 2 thay đổi', exact: true }).click();
  expect(api.writes).toHaveLength(0);
  await page.getByRole('dialog').getByRole('button', { name: 'Hủy', exact: true }).click();
  expect(api.writes).toHaveLength(0);
  await page.getByRole('button', { name: 'Áp dụng 2 thay đổi', exact: true }).click();
  await page.getByRole('button', { name: 'Áp dụng thay đổi', exact: true }).click();
  const result = page.getByRole('region', { name: 'Kết quả xử lý' });
  await expect(result).toContainText('Đã cập nhật 1/2 bản sửa');
  await expect(result).toContainText('Bộ điều khiển đèn: Dữ liệu đã đổi. Mở thay đổi để xử lý phần còn thiếu.');
  expect(api.writes).toHaveLength(2);
  await expect(page.getByLabel('Danh sách bản sửa').getByText('Ổ cắm máy tính', { exact: true })).toHaveCount(0);
  await mkdir(artifacts, { recursive: true });
  await page.screenshot({ path: path.join(artifacts, 'product-revision-queue.png'), fullPage: true });
  const axe = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze();
  expect(axe.violations).toEqual([]);
  for (const width of [320, 390, 768]) { await page.setViewportSize({ width, height: 844 }); expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width); }
  expect(api.unexpected).toEqual([]);
});

test('a product editor cannot open the Super Admin publication queue', async ({ page }) => {
  const api = await fixture(page, false);
  await page.goto('/admin/product-revisions');
  await expect(page.getByRole('alert').filter({ hasText: 'Chỉ Super Admin' })).toBeVisible();
  await expect(page.getByRole('button', { name: /Công bố/ })).toHaveCount(0);
  expect(api.writes).toHaveLength(0);
});

test('Super Admin can save and publish a live product in one explicit action', async ({ page }) => {
  const api = await fixture(page);
  await page.goto(`/admin/product-groups/${groupId}`);
  const name = page.getByLabel('Tên sản phẩm', { exact: true });
  await expect(name).toHaveValue('Ổ cắm máy tính');
  await name.fill('Ổ cắm máy tính hoàn thiện');
  await page.getByRole('button', { name: 'Lưu và công bố', exact: true }).click();
  await expect(page.getByText('Đã lưu và công bố thay đổi.', { exact: true })).toBeVisible();
  await expect(name).toHaveValue('Ổ cắm máy tính hoàn thiện');
  expect(api.writes.map((write) => write.body.decision ?? 'save')).toEqual(['save', 'publish']);
  expect(api.unexpected).toEqual([]);
});

test('a stale change is resolved in place with a current comparison and its old task moves to history', async ({ page }) => {
  const api = await fixture(page);
  await page.goto(`/admin/product-groups/${thirdId}`);
  const revisions = page.getByRole('region', { name: 'Bản sửa sản phẩm' });
  await expect(revisions.getByRole('button', { name: 'Xem và xử lý' })).toBeEnabled();
  await expect(revisions.getByRole('link', { name: 'Công bố hàng loạt' })).toHaveCount(0);
  await expect(revisions.getByRole('textbox')).toHaveCount(0);
  await revisions.getByRole('button', { name: 'Xem và xử lý', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText('Tên đang dùng',{exact:true})).toBeVisible();
  await expect(dialog.getByText('Tên mới',{exact:true})).toBeVisible();
  expect(api.writes).toHaveLength(0);
  await dialog.getByRole('button', { name: 'Áp dụng phần còn thiếu', exact: true }).click();
  await expect(revisions.getByText('Không còn thay đổi chờ xử lý.', { exact: true })).toBeVisible();
  await expect(revisions.getByText('Lịch sử đã xử lý (1)',{exact:true})).toBeVisible();
  expect(api.writes).toHaveLength(1);
  expect(api.writes[0].body.decision).toBe('apply');
  expect(api.writes[0].body.expected_fingerprint).toBe('a'.repeat(64));
  expect(api.unexpected).toEqual([]);
});

test('keeping current content closes the request without another edit screen or a reason form',async({page})=>{
  const api=await fixture(page);await page.goto(`/admin/product-groups/${thirdId}`);
  const revisions=page.getByRole('region',{name:'Bản sửa sản phẩm'});
  await revisions.getByRole('button',{name:'Giữ nội dung hiện tại',exact:true}).click();
  const dialog=page.getByRole('dialog');await expect(dialog.getByRole('textbox')).toHaveCount(0);
  expect(api.writes).toHaveLength(0);
  await dialog.getByRole('button',{name:'Giữ hiện tại và đóng yêu cầu',exact:true}).click();
  await expect(revisions.getByText('Không còn thay đổi chờ xử lý.',{exact:true})).toBeVisible();
  expect(api.writes[0].body).toEqual({decision:'reject',reason:'Giữ nội dung hiện tại sau khi xem thay đổi.'});
});

test('an already applied request closes without another publication and keeps finished history collapsed on mobile',async({page})=>{
  const api=await fixture(page);await page.setViewportSize({width:390,height:844});
  await page.route('**/revisions/*/resolution',route=>route.fulfill({json:{ok:true,data:{current_snapshot:{},current_fingerprint:'b'.repeat(64),patch:{},has_changes:false,can_apply:true,message:''}}}));
  await page.goto(`/admin/product-groups/${thirdId}?revision=${api.revisions[2].id}`);
  const revisions=page.getByRole('region',{name:'Bản sửa sản phẩm'});
  await revisions.getByRole('button',{name:'Xem và xử lý',exact:true}).click();
  const dialog=page.getByRole('dialog');await expect(dialog).toContainText('Nội dung đề xuất đã có trên website.');
  await expect(dialog.getByRole('button',{name:'Áp dụng phần còn thiếu',exact:true})).toHaveCount(0);
  await dialog.getByRole('button',{name:'Đóng yêu cầu đã xong',exact:true}).click();
  await expect(revisions.getByText('Không còn thay đổi chờ xử lý.',{exact:true})).toBeVisible();
  const history=revisions.locator('details').filter({has:page.locator('summary').filter({hasText:'Lịch sử đã xử lý'})}).first();await expect(history).not.toHaveAttribute('open','');
  expect(api.writes).toHaveLength(1);expect(api.writes[0].path).toMatch(/\/resolve$/);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  await mkdir(artifacts,{recursive:true});await page.screenshot({path:path.join(artifacts,'product-change-resolved-mobile.png'),fullPage:true});
});

test('a publication race explains that nothing was overwritten and offers a new comparison',async({page})=>{
  const api=await fixture(page);
  await page.route('**/revisions/*/resolve',route=>route.fulfill({status:409,json:{ok:false,error:{code:'PRODUCT_REVISION_STALE'}}}));
  await page.goto(`/admin/product-groups/${thirdId}`);const revisions=page.getByRole('region',{name:'Bản sửa sản phẩm'});
  await revisions.getByRole('button',{name:'Xem và xử lý',exact:true}).click();const dialog=page.getByRole('dialog');
  await dialog.getByRole('button',{name:'Áp dụng phần còn thiếu',exact:true}).click();
  await expect(dialog.getByRole('alert')).toContainText('Nội dung vừa thay đổi.');
  await dialog.getByRole('button',{name:'Đọc lại nội dung mới',exact:true}).click();
  await expect(dialog.getByRole('alert')).toHaveCount(0);expect(api.revisions[2].status).toBe('pending_review');
  const axe=await new AxeBuilder({page}).withTags(['wcag2a','wcag2aa','wcag21aa']).analyze();expect(axe.violations).toEqual([]);
  await mkdir(artifacts,{recursive:true});await page.screenshot({path:path.join(artifacts,'product-change-current-comparison.png'),fullPage:true});
});

test('Information shows product code and shared specifications directly, alongside existing variants',async({page})=>{
  await fixture(page,true,true);await page.goto(`/admin/product-groups/${groupId}`);
  await expect(page.getByLabel('Mã sản phẩm / Model',{exact:true})).toHaveValue('BASE-16A');
  const specifications=page.getByRole('region',{name:'Thông số sản phẩm',exact:true});
  await expect(specifications.getByLabel('Tên thông số 1.1',{exact:true})).toHaveValue('Dòng điện');
  await expect(specifications.getByLabel('Giá trị thông số 1.1',{exact:true})).toHaveValue('16 A');
  await expect(page.locator('#product-group-variants')).toContainText('SCUE2');
  await mkdir(artifacts,{recursive:true});await page.locator('#product-group-main').screenshot({path:path.join(artifacts,'product-information-desktop.png')});
  await page.setViewportSize({width:390,height:844});await specifications.scrollIntoViewIfNeeded();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  await page.screenshot({path:path.join(artifacts,'product-information-mobile.png')});
});

test('a product with zero variants edits its own code and specifications in one save',async({page})=>{
  const api=await fixture(page,true,false,true);await page.goto(`/admin/product-groups/${groupId}`);
  await expect(page.getByRole('button',{name:'Thêm mã sản phẩm',exact:true})).toHaveCount(0);
  await expect(page.locator('#product-group-variants')).toHaveCount(0);
  await page.getByLabel('Mã sản phẩm / Model',{exact:true}).fill('SINGLE-100W');
  const specifications=page.getByRole('region',{name:'Thông số sản phẩm',exact:true});
  await specifications.getByRole('button',{name:'Thêm thông số',exact:true}).click();
  await specifications.getByLabel('Tên thông số 1.1',{exact:true}).fill('Công suất');await specifications.getByLabel('Giá trị thông số 1.1',{exact:true}).fill('100 W');
  await page.getByRole('button',{name:'Lưu thay đổi',exact:true}).click();
  await expect(page.getByLabel('Mã sản phẩm / Model',{exact:true})).toHaveValue('SINGLE-100W');
  await page.reload();await expect(page.getByLabel('Mã sản phẩm / Model',{exact:true})).toHaveValue('SINGLE-100W');
  await expect(specifications.getByLabel('Giá trị thông số 1.1',{exact:true})).toHaveValue('100 W');
  expect(api.writes.filter(call=>call.path==='/song-thanh/product-variants')).toHaveLength(0);
  expect(api.writes.find(call=>call.path===`/song-thanh/product-groups/${groupId}`)?.body).toMatchObject({model_code:'SINGLE-100W',spec_groups:[{group_name:'Thông số kỹ thuật',items:[{spec_name:'Công suất',spec_value:'100 W'}]}]});
  expect(api.unexpected).toEqual([]);
});

test('unsaved product information remains intact while a variant is viewed',async({page})=>{
  await fixture(page,true,true);await page.goto(`/admin/product-groups/${groupId}`);
  await page.getByLabel('Mã sản phẩm / Model',{exact:true}).fill('Mã chưa lưu');
  await page.getByLabel('Giá trị thông số 1.1',{exact:true}).fill('20 A');
  await page.locator('#product-group-variants').getByRole('button',{name:/Xem hoặc sửa biến thể/}).click();
  const dialog=page.getByRole('dialog');await expect(dialog.getByRole('group',{name:'Thông số Dòng điện',exact:true}).getByRole('textbox',{name:'Giá trị thông số',exact:true})).toBeDisabled();
  await dialog.getByRole('button',{name:'Đóng',exact:true}).first().click();
  await expect(page.getByLabel('Mã sản phẩm / Model',{exact:true})).toHaveValue('Mã chưa lưu');await expect(page.getByLabel('Giá trị thông số 1.1',{exact:true})).toHaveValue('20 A');
});

test('the existing single variant model appears in product Information without a duplicate code write',async({page})=>{
  const api=await fixture(page,true,true,false,true);await page.goto(`/admin/product-groups/${groupId}`);
  await expect(page.getByLabel('Mã sản phẩm / Model',{exact:true})).toHaveValue('SCUE2');
  await expect(page.getByText('Mã model của biến thể duy nhất đang có.',{exact:true})).toBeVisible();
  await page.getByLabel('Tên sản phẩm',{exact:true}).fill('Tên đã chỉnh');await page.getByRole('button',{name:'Lưu và công bố',exact:true}).click();
  await expect.poll(()=>api.writes.filter(call=>call.path===`/song-thanh/product-groups/${groupId}`).length).toBe(1);
  expect(api.writes.find(call=>call.path===`/song-thanh/product-groups/${groupId}`)?.body).not.toHaveProperty('model_code');
});

test('public price rejects letters, exponent notation and pasted text while retaining digits',async({page})=>{
  await fixture(page,true,true);await page.goto(`/admin/product-groups/${groupId}`);await page.locator('#product-group-variants').getByRole('button',{name:/Xem hoặc sửa biến thể/}).click();
  const dialog=page.getByRole('dialog');await dialog.getByLabel('Cách hiển thị giá',{exact:true}).selectOption('public_price');
  const price=dialog.getByLabel('Giá công khai (đồng)',{exact:true});await price.fill('1250000');await price.pressSequentially('abc');
  await expect(price).toHaveValue('1250000');await expect(dialog.getByRole('alert')).toContainText('Giá chỉ nhận chữ số');
  await price.fill('2e6');await expect(price).toHaveValue('1250000');
  await price.fill('12345678901');await expect(price).toHaveValue('1250000');
  await price.fill('2147483648');await expect(price).toHaveValue('1250000');
  await price.fill('1500000');await expect(dialog.getByRole('alert')).toHaveCount(0);await expect(dialog.getByText(/Giá tham khảo trên website · 1\.500\.000\s*₫/)).toBeVisible();
});

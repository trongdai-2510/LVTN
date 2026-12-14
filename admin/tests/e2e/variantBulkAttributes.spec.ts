import {openNiaAction,pickNiaRecord} from './niaUi';
import {test,expect,type APIRequestContext} from '@playwright/test';
import {randomUUID} from 'node:crypto';
import {resolve} from 'node:path';
import {getQaAuth,loginQaActor,type QaAuth} from './qaAuth';

const api=process.env.API_BASE_URL!;
function stored(auth:QaAuth){return{accessToken:auth.access_token,refreshToken:auth.refresh_token,user:auth.user,roles:auth.roles,permissions:auth.permissions};}

test('product Information saves and publishes its own code and specifications with zero variants',async({page,request})=>{
  const admin=await getQaAuth(request,api),headers={Authorization:`Bearer ${admin.access_token}`},token=randomUUID();
  const source=(await(await request.get(`${api}/public/product-groups?page_size=1`)).json()).data.items[0];
  const original=(await(await request.get(`${api}/public/product-groups/${source.slug}`)).json()).data.product_group;
  const response=await request.post(`${api}/song-thanh/product-groups`,{headers,data:{name:`QA Information ${token}`,slug:`qa-info-${token}`,category_id:original.category_id,brand_id:original.brand_id,thumbnail_file_id:original.thumbnail_file_id}});
  expect(response.ok()).toBeTruthy();const group=(await response.json()).data.product_group,code=`INFO-${token}`;
  await page.addInitScript(auth=>sessionStorage.setItem('song-thanh-admin-auth',JSON.stringify(auth)),stored(admin));await page.goto(`/admin/product-groups/${group.id}`);
  await page.getByLabel('Mã sản phẩm / Model',{exact:true}).fill(code);
  const specifications=page.getByRole('region',{name:'Thông số sản phẩm',exact:true});await specifications.getByRole('button',{name:'Thêm thông số',exact:true}).click();
  await specifications.getByLabel('Tên thông số 1.1',{exact:true}).fill('Công suất');await specifications.getByLabel('Giá trị thông số 1.1',{exact:true}).fill('100 W');
  await page.getByRole('button',{name:'Lưu thay đổi',exact:true}).click();await expect(page.getByText('Đã lưu thay đổi.',{exact:true})).toBeVisible();
  await page.reload();await expect(page.getByLabel('Mã sản phẩm / Model',{exact:true})).toHaveValue(code);await expect(specifications.getByLabel('Giá trị thông số 1.1',{exact:true})).toHaveValue('100 W');
  const detail=(await(await request.get(`${api}/song-thanh/product-groups/${group.id}`,{headers})).json()).data;
  expect(detail.dependency_counts.active_variants).toBe(0);expect(detail.product_group.model_code).toBe(code);expect(detail.product_group.spec_groups[0].items).toContainEqual(expect.objectContaining({spec_name:'Công suất',spec_value:'100 W'}));
  expect((await request.put(`${api}/song-thanh/product-groups/${group.id}`,{headers,data:{review_status:'approved',publish_status:'published',expected_updated_at:detail.product_group.updated_at}})).ok()).toBeTruthy();
  const published=(await(await request.get(`${api}/public/product-groups/${group.slug}`)).json()).data;expect(published.product_group.model_code).toBe(code);expect(published.variants).toHaveLength(0);expect(published.shared_spec_groups[0].items).toContainEqual(expect.objectContaining({spec_name:'Công suất',spec_value:'100 W'}));
});
async function fixture(request:APIRequestContext,count=15,nia=false){
  const admin=await getQaAuth(request,api),headers={Authorization:`Bearer ${admin.access_token}`},token=randomUUID();
  const source=(await(await request.get(`${api}/public/product-groups?page_size=1`)).json()).data.items[0];
  const original=(await(await request.get(`${api}/public/product-groups/${source.slug}`)).json()).data.product_group;
  const created=await request.post(`${api}/song-thanh/product-groups`,{headers,data:{name:`QA bulk attribute ${token}`,slug:`qa-bulk-${token}`,category_id:original.category_id,brand_id:original.brand_id,thumbnail_file_id:original.thumbnail_file_id}});expect(created.status()).toBe(201);const group=(await created.json()).data.product_group;
  const variants:Array<{id:string;model:string;sku:string}>=[];
  for(let index=0;index<count;index++){
    const model=`Maker-00${index}-AbC-${token}-100W/220-240V-${'FullModel'.repeat(4)}`,sku=`PRIVATE-SKU-${token}-${index}`;
    const response=await request.post(`${api}/song-thanh/product-variants`,{headers,data:{product_group_id:group.id,model_code:model,sku,variant_name:`QA bulk item ${index}`,public_price_mode:'contact_for_quote'}});expect(response.status()).toBe(201);const variant=(await response.json()).data.product_variant;variants.push({id:variant.id,model,sku});
    for(const [attribute_name,attribute_value]of [['Công suất','100 W'],['Power Factor','0.95']])expect((await request.post(`${api}/song-thanh/product-variants/${variant.id}/attributes`,{headers,data:{attribute_name,attribute_value}})).status()).toBe(201);
  }
  const current=(await(await request.get(`${api}/song-thanh/product-groups/${group.id}`,{headers})).json()).data.product_group;
  expect((await request.put(`${api}/song-thanh/product-groups/${group.id}`,{headers,data:{review_status:'approved',publish_status:'published',expected_updated_at:current.updated_at}})).ok()).toBeTruthy();
  for(const variant of variants){const current=(await(await request.get(`${api}/song-thanh/product-variants/${variant.id}`,{headers})).json()).data.product_variant;expect((await request.put(`${api}/song-thanh/product-variants/${variant.id}`,{headers,data:{review_status:'approved',publish_status:'published',expected_updated_at:current.updated_at}})).ok()).toBeTruthy();}
  const role=await request.post(`${api}/song-thanh/admin-roles`,{headers,data:{name:`QA bulk editor ${token}`}});expect(role.status()).toBe(201);const roleId=(await role.json()).data.role.id;
  expect((await request.put(`${api}/song-thanh/admin-roles/${roleId}/permissions`,{headers,data:{permission_codes:['product_group.read','product_variant.read','product_variant.update',...(nia?['ai.use']:[])]}})).ok()).toBeTruthy();
  const email=`bulk-editor-${token}@qa.invalid`,password=`Fixture!${randomUUID()}`;expect((await request.post(`${api}/song-thanh/admin-users`,{headers,data:{display_name:'QA bulk editor',email,temporary_password:password,role_ids:[roleId]}})).status()).toBe(201);
  const login=await loginQaActor(request,api,email,password);expect(login.ok()).toBeTruthy();const editor=(await login.json()).data as QaAuth;
  return{admin,headers,editor,editorHeaders:{Authorization:`Bearer ${editor.access_token}`},roleId,group,variants};
}

test('B5-03 bulk UI previews 15 models, changes only the chosen field through review and replays without duplicate work',async({page,browser,request})=>{
  const {admin,headers,editor,editorHeaders,group,variants}=await fixture(request);
  const powers=async()=>{const response=await request.post(`${api}/public/product-comparison/resolve`,{data:{items:variants.slice(0,2).map(variant=>({scope:'variant',id:variant.id}))}});expect(response.ok()).toBeTruthy();return(await response.json()).data.rows.find((row:{key:string})=>row.key.startsWith('meaning:active_power:')).cells.map((cell:{text:string})=>cell.text);};
  expect(await powers()).toEqual(['100 W','100 W']);
  await page.addInitScript(auth=>sessionStorage.setItem('song-thanh-admin-auth',JSON.stringify(auth)),stored(editor));await page.goto(`/admin/product-variants?q=${encodeURIComponent(group.name)}&page_size=20`);
  const firstCheckbox=page.locator('[data-variant-list-table="true"] tbody tr').first().getByRole('checkbox');await firstCheckbox.check();
  const allCheckbox=page.getByRole('checkbox',{name:'Chọn tất cả biến thể trên trang này',exact:true});await expect.poll(()=>allCheckbox.evaluate(element=>(element as HTMLInputElement).indeterminate)).toBe(true);await allCheckbox.focus();await page.keyboard.press('Space');await expect(allCheckbox).toBeChecked();
  await page.getByRole('button',{name:'Sửa một thuộc tính cho 15 biến thể',exact:true}).click();
  const modal=page.getByRole('dialog',{name:'Sửa thuộc tính kỹ thuật hàng loạt',exact:true});await modal.getByRole('textbox',{name:'Tên thuộc tính đúng như trong biến thể',exact:true}).fill('Công suất');await modal.getByRole('textbox',{name:'Giá trị mới, kèm đơn vị khi có',exact:true}).fill('150 W');
  const previewed=page.waitForResponse(response=>response.request().method()==='POST'&&response.url().endsWith('/variant-attribute-bulk/preview'));await modal.getByRole('button',{name:'Xem trước từng biến thể',exact:true}).click();const previewResponse=await previewed;expect(previewResponse.ok()).toBeTruthy();const preview=(await previewResponse.json()).data;
  expect(preview.counts.ready).toBe(15);await expect(modal.getByRole('article')).toHaveCount(15);await expect(modal).not.toContainText('PRIVATE-SKU-');
  for(const width of [320,390,1440]){await page.setViewportSize({width,height:1000});expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);const row=modal.getByRole('article',{name:`Biến thể ${variants[0].model}`,exact:true});await expect(row).toContainText(variants[0].model);const box=await row.boundingBox();expect(box!.x+box!.width).toBeLessThanOrEqual(width);}
  await page.setViewportSize({width:320,height:1000});await modal.getByRole('article').first().screenshot({path:resolve('../tmp/nia-qa/variant-bulk-attribute-mobile.png')});
  await modal.getByRole('checkbox',{name:'Tôi đã đối chiếu các dòng được chọn và chỉ muốn sửa thuộc tính này.',exact:true}).check();
  const applying=page.waitForResponse(response=>response.request().method()==='POST'&&response.url().endsWith(`/variant-attribute-bulk/${preview.id}/apply`));await modal.getByRole('button',{name:'Áp dụng 15 dòng đã chọn',exact:true}).click();const applyResponse=await applying;expect(applyResponse.ok()).toBeTruthy();const result=(await applyResponse.json()).data;expect(result.counts.pending_review).toBe(15);expect(result.counts.applied).toBe(0);expect(await powers()).toEqual(['100 W','100 W']);
  const replay=await request.post(`${api}/song-thanh/variant-attribute-bulk/${preview.id}/apply`,{headers:editorHeaders,data:{variant_ids:variants.map(variant=>variant.id)}});expect(replay.ok()).toBeTruthy();
  const revisions=await request.get(`${api}/song-thanh/product-groups/${group.id}/revisions`,{headers});expect((await revisions.json()).data.items).toHaveLength(15);
  const reviewerContext=await browser.newContext({baseURL:process.env.ADMIN_BASE_URL});
  try{
    await reviewerContext.addInitScript(auth=>sessionStorage.setItem('song-thanh-admin-auth',JSON.stringify(auth)),stored(admin));const reviewer=await reviewerContext.newPage();await reviewer.goto(`/admin/product-groups/${group.id}`);
    const pending=reviewer.getByRole('region',{name:'Bản sửa sản phẩm',exact:true}).getByRole('article',{name:'Thay đổi cần xử lý',exact:true}).filter({hasText:variants[0].model});await expect(pending.getByText('150 W',{exact:true})).toBeVisible();await pending.getByRole('button',{name:'Áp dụng lên website',exact:true}).click();await reviewer.getByRole('button',{name:'Áp dụng thay đổi',exact:true}).click();await expect.poll(powers).toEqual(['150 W','100 W']);
    await modal.getByRole('button',{name:'Tải kết quả hiện tại',exact:true}).click();await expect(modal.getByRole('article',{name:`Biến thể ${variants[0].model}`,exact:true})).toContainText('đã công bố');
    for(const original of [variants[0],variants[14]]){const response=await request.get(`${api}/song-thanh/product-variants/${original.id}`,{headers});const current=(await response.json()).data.product_variant;expect(current.model_code).toBe(original.model);expect(current.sku).toBe(original.sku);const attributes=(await(await request.get(`${api}/song-thanh/product-variants/${original.id}/attributes`,{headers})).json()).data.items;expect(attributes.find((row:{attribute_name:string})=>row.attribute_name==='Power Factor').attribute_value).toBe('0.95');}
  }finally{await reviewerContext.close();}
});

test('B5-04 bulk UI isolates an archived selection and reports one pending row without claiming the whole batch applied',async({page,request})=>{
  const {headers,editor,group,variants}=await fixture(request,2);
  await page.addInitScript(auth=>sessionStorage.setItem('song-thanh-admin-auth',JSON.stringify(auth)),stored(editor));
  await page.goto(`/admin/product-variants?q=${encodeURIComponent(group.name)}&page_size=20`);
  await page.getByRole('checkbox',{name:'Chọn tất cả biến thể trên trang này',exact:true}).check();
  await page.getByRole('button',{name:'Sửa một thuộc tính cho 2 biến thể',exact:true}).click();
  const modal=page.getByRole('dialog',{name:'Sửa thuộc tính kỹ thuật hàng loạt',exact:true});
  // The selection is intentionally stale: another authorized actor archives one
  // model before preview. The API must report that ID rather than substitute it.
  const detail=(await(await request.get(`${api}/song-thanh/product-variants/${variants[1].id}`,{headers})).json()).data.product_variant;
  expect((await request.post(`${api}/song-thanh/product-variants/${variants[1].id}/archive`,{headers,data:{expected_updated_at:detail.updated_at}})).ok()).toBeTruthy();
  await modal.getByRole('textbox',{name:'Tên thuộc tính đúng như trong biến thể',exact:true}).fill('Công suất');
  await modal.getByRole('textbox',{name:'Giá trị mới, kèm đơn vị khi có',exact:true}).fill('150 W');
  const previewed=page.waitForResponse(response=>response.request().method()==='POST'&&response.url().endsWith('/variant-attribute-bulk/preview'));
  await modal.getByRole('button',{name:'Xem trước từng biến thể',exact:true}).click();
  const previewResponse=await previewed;expect(previewResponse.ok()).toBeTruthy();const preview=(await previewResponse.json()).data;
  expect(preview.counts).toMatchObject({ready:1,blocked:1,applied:0,pending_review:0});
  await expect(modal.getByRole('article')).toHaveCount(2);
  const blocked=modal.getByRole('article').filter({hasText:'Không hỗ trợ'});await expect(blocked).toHaveCount(1);await expect(blocked.getByRole('checkbox')).toHaveCount(0);
  await expect(modal.getByRole('article',{name:`Biến thể ${variants[0].model}`,exact:true})).toContainText(variants[0].model);
  await modal.getByRole('checkbox',{name:'Tôi đã đối chiếu các dòng được chọn và chỉ muốn sửa thuộc tính này.',exact:true}).check();
  const applied=page.waitForResponse(response=>response.request().method()==='POST'&&response.url().endsWith(`/variant-attribute-bulk/${preview.id}/apply`));
  await modal.getByRole('button',{name:'Áp dụng 1 dòng đã chọn',exact:true}).click();
  const applyResponse=await applied;expect(applyResponse.ok()).toBeTruthy();const result=(await applyResponse.json()).data;
  expect(result.counts).toMatchObject({ready:0,pending_review:1,blocked:1,applied:0,failed:0});
  const status=modal.getByRole('status',{name:'Kết quả cập nhật thuộc tính',exact:true});await expect(status).toContainText('Đã gửi chờ duyệt: 1');await expect(status).toContainText('Không hỗ trợ: 1');await expect(status).toContainText('Đã sửa bản nháp: 0');
  const revisions=(await(await request.get(`${api}/song-thanh/product-groups/${group.id}/revisions`,{headers})).json()).data.items;expect(revisions).toHaveLength(1);expect(revisions[0].patch.child_edit.variant_id).toBe(variants[0].id);
  const attributes=(await(await request.get(`${api}/song-thanh/product-variants/${variants[0].id}/attributes`,{headers})).json()).data.items;
  expect(attributes.find((row:{attribute_name:string})=>row.attribute_name==='Công suất').attribute_value).toBe('100 W');
  expect(attributes.find((row:{attribute_name:string})=>row.attribute_name==='Power Factor').attribute_value).toBe('0.95');
  await expect(modal).not.toContainText('PRIVATE-SKU-');
});

test('bulk HTTP rejects forged scopes and revoked writers without bypassing preview ownership',async({request})=>{
  const {headers,editorHeaders,roleId,variants}=await fixture(request,2),raw={variant_ids:variants.map(row=>row.id),attribute_name:'Công suất',attribute_value:'150 W',add_if_missing:false,request_key:randomUUID()};
  expect((await request.post(`${api}/song-thanh/variant-attribute-bulk/preview`,{data:raw})).status()).toBe(401);
  expect((await request.post(`${api}/song-thanh/variant-attribute-bulk/preview`,{headers:editorHeaders,data:{...raw,publish_status:'published'}})).status()).toBe(400);
  const response=await request.post(`${api}/song-thanh/variant-attribute-bulk/preview`,{headers:editorHeaders,data:raw});expect(response.ok()).toBeTruthy();const preview=(await response.json()).data;
  expect((await request.get(`${api}/song-thanh/variant-attribute-bulk/${preview.id}`,{headers})).status()).toBe(404);
  expect((await request.post(`${api}/song-thanh/variant-attribute-bulk/${preview.id}/apply`,{headers:editorHeaders,data:{variant_ids:[randomUUID()]}})).status()).toBe(400);
  expect((await request.put(`${api}/song-thanh/admin-roles/${roleId}/permissions`,{headers,data:{permission_codes:['product_group.read','product_variant.read']}})).ok()).toBeTruthy();
  const denied=await request.post(`${api}/song-thanh/variant-attribute-bulk/${preview.id}/apply`,{headers:editorHeaders,data:{variant_ids:raw.variant_ids}});expect([401,403]).toContain(denied.status());
});

test('NIA variant preview confirms one attribute through review and reloads the actual published state',async({page,browser,request})=>{
  const {admin,headers,editor,editorHeaders,roleId,group,variants}=await fixture(request,1,true),variant=variants[0];
  await page.addInitScript(auth=>sessionStorage.setItem('song-thanh-admin-auth',JSON.stringify(auth)),stored(editor));await page.goto('/admin/nia');
  await expect(page.getByText('Sẵn sàng',{exact:true})).toBeVisible();
  await openNiaAction(page,'Cập nhật');
  await page.getByLabel('Nội dung cần cập nhật',{exact:true}).selectOption('variant');
  await pickNiaRecord(page,variant.model);
  await page.getByLabel('Thuộc tính cần sửa',{exact:true}).fill('Công suất');await page.getByLabel('Nội dung mới',{exact:true}).fill('150 W');
  let release!:()=>void,ready!:()=>void;const proceed=new Promise<void>(resolve=>{release=resolve;}),accepted=new Promise<void>(resolve=>{ready=resolve;});
  await page.route('**/nia/conversations/*/proposals',async route=>{const response=await route.fetch();ready();await proceed;await route.fulfill({response});});
  try{
    await page.getByRole('button',{name:'Xem trước thay đổi',exact:true}).click();await accepted;
    await expect(page.getByLabel('Nội dung cần cập nhật',{exact:true})).toBeDisabled();await expect(page.getByLabel('Thuộc tính cần sửa',{exact:true})).toBeDisabled();await expect(page.getByLabel('Nội dung mới',{exact:true})).toBeDisabled();
  }finally{release();}
  const proposal=page.getByRole('article',{name:'Đề xuất thay đổi',exact:true});await expect(proposal).toContainText(variant.model);await expect(proposal).toContainText('100 W');await expect(proposal).toContainText('150 W');await expect(proposal).not.toContainText('PRIVATE-SKU-');
  const attributes=async()=>(await(await request.get(`${api}/song-thanh/product-variants/${variant.id}/attributes`,{headers})).json()).data.items as Array<{attribute_name:string;attribute_value:string}>;
  expect((await attributes()).find(row=>row.attribute_name==='Công suất')?.attribute_value).toBe('100 W');
  const confirming=page.waitForResponse(response=>response.request().method()==='POST'&&/\/nia\/actions\/[^/]+\/confirm$/.test(response.url()));
  await proposal.getByRole('button',{name:'Xác nhận thay đổi',exact:true}).click();const response=await confirming;expect(response.ok()).toBeTruthy();const outcome=(await response.json()).data.result;expect(outcome.state).toBe('pending_review');expect(outcome.product_group_id).toBe(group.id);
  await expect(proposal.getByRole('link',{name:'Xem bản sửa',exact:true})).toHaveAttribute('href',`/admin/product-groups/${group.id}?revision=${outcome.revision_id}`);
  expect((await attributes()).find(row=>row.attribute_name==='Công suất')?.attribute_value).toBe('100 W');
  expect((await request.post(`${api}/song-thanh/product-groups/${group.id}/revisions/${outcome.revision_id}/decision`,{headers:editorHeaders,data:{decision:'publish'}})).status()).toBe(403);
  const reviewerContext=await browser.newContext({baseURL:process.env.ADMIN_BASE_URL});
  try{
    await reviewerContext.addInitScript(auth=>sessionStorage.setItem('song-thanh-admin-auth',JSON.stringify(auth)),stored(admin));const reviewer=await reviewerContext.newPage();await reviewer.goto(`/admin/product-groups/${group.id}?revision=${outcome.revision_id}`);
    const revision=reviewer.getByRole('region',{name:'Bản sửa sản phẩm',exact:true}).getByRole('article',{name:'Thay đổi cần xử lý',exact:true}).filter({hasText:variant.model});await revision.getByRole('button',{name:'Áp dụng lên website',exact:true}).click();await reviewer.getByRole('button',{name:'Áp dụng thay đổi',exact:true}).click();
    await expect.poll(async()=>(await attributes()).find(row=>row.attribute_name==='Công suất')?.attribute_value).toBe('150 W');
    await page.reload();await expect(page.getByRole('article',{name:'Đề xuất thay đổi',exact:true})).toContainText('Bản sửa đã được công bố.');
    const saved=(await(await request.get(`${api}/song-thanh/product-variants/${variant.id}`,{headers})).json()).data.product_variant;expect(saved.sku).toBe(variant.sku);expect(saved.model_code).toBe(variant.model);expect((await attributes()).find(row=>row.attribute_name==='Power Factor')?.attribute_value).toBe('0.95');
    for(const width of [320,390,1440]){await page.setViewportSize({width,height:1000});if(width<768)await page.getByRole('button',{name:'Trao đổi',exact:true}).click();await expect(page.getByRole('article',{name:'Đề xuất thay đổi',exact:true})).toContainText(variant.model);expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);}
    await page.setViewportSize({width:320,height:1000});await page.getByRole('article',{name:'Đề xuất thay đổi',exact:true}).screenshot({path:resolve('../tmp/nia-qa/nia-variant-proposal-mobile.png')});
    expect((await request.put(`${api}/song-thanh/admin-roles/${roleId}/permissions`,{headers,data:{permission_codes:['ai.use','product_variant.read','product_variant.update']}})).ok()).toBeTruthy();
    const limitedContext=await browser.newContext({baseURL:process.env.ADMIN_BASE_URL});
    try{
      await limitedContext.addInitScript(auth=>sessionStorage.setItem('song-thanh-admin-auth',JSON.stringify(auth)),stored({...editor,permissions:editor.permissions.filter(code=>code!=='product_group.read')}));
      const limited=await limitedContext.newPage();let verificationOutage=true;
      await limited.route('**/auth/me',async route=>{if(verificationOutage)await route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({ok:false,error:{code:'QA_AUTH_VERIFICATION_OUTAGE',message:'Explicit verification outage fixture'}})});else await route.continue();});
      await limited.goto('/admin/nia');await expect(limited.getByRole('heading',{name:'Chưa thể xác minh quyền truy cập',exact:true})).toBeVisible();await expect(limited.getByRole('region',{name:'Không gian NIA',exact:true})).toHaveCount(0);
      verificationOutage=false;const verified=limited.waitForResponse(candidate=>candidate.request().method()==='GET'&&candidate.url().endsWith('/auth/me'));await limited.getByRole('button',{name:'Thử lại',exact:true}).click();const verification=await verified;expect(verification.status()).toBe(200);expect((await verification.json()).data.permissions).not.toContain('product_group.read');
      await limited.getByRole('button',{name:'Mở lịch sử trò chuyện',exact:true}).click();
      const history=limited.getByRole('navigation',{name:'Các cuộc trò chuyện',exact:true});await expect(history.getByRole('button')).toHaveCount(1);await history.getByRole('button').first().click();
      const limitedProposal=limited.getByRole('article',{name:'Đề xuất thay đổi',exact:true});await expect(limitedProposal.getByRole('link',{name:'Xem model',exact:true})).toHaveAttribute('href',`/admin/product-variants/${variant.id}`);await expect(limitedProposal.getByRole('link',{name:'Xem sản phẩm',exact:true})).toHaveCount(0);
    }finally{await limitedContext.close();}
  }finally{await reviewerContext.close();}
});

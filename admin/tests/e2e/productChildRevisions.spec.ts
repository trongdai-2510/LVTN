import {test,expect,type APIRequestContext} from '@playwright/test';
import {randomUUID} from 'node:crypto';
import {resolve} from 'node:path';
import {createRequire} from 'node:module';
import {getQaAuth,loginQaActor,type QaAuth} from './qaAuth';

const api=process.env.API_BASE_URL!;
function stored(auth:QaAuth){return{accessToken:auth.access_token,refreshToken:auth.refresh_token,user:auth.user,roles:auth.roles,permissions:auth.permissions};}

test('uploaded media stays off the public product until a reviewer publishes; the media result follows the real review status',async({page,browser,request})=>{
  const {admin,headers,editor,editorHeaders,group,variant,model,internal}=await fixture(request,true,['file.read','file.create']);
  const sharp:typeof import('sharp').default=createRequire(resolve('../api/package.json'))('sharp');
  const image=await sharp({create:{width:16,height:16,channels:3,background:{r:50,g:100,b:150}}}).png().toBuffer();
  const publicImages=async()=>{const response=await request.get(`${api}/public/product-groups/${group.slug}`);expect(response.ok()).toBeTruthy();return(await response.json()).data.images as Array<{file_id:string}>;};
  const before=await publicImages(),aiRequests:string[]=[],errors:string[]=[];
  page.on('request',incoming=>{if(incoming.method()==='POST'&&/analysis-jobs|analyze-local|assistant\/ask|nia\/conversations/.test(incoming.url()))aiRequests.push(incoming.url());});
  page.on('pageerror',error=>errors.push(error.message));
  await page.addInitScript(auth=>sessionStorage.setItem('song-thanh-admin-auth',JSON.stringify(auth)),stored(editor));
  await page.goto('/admin/media');
  await page.getByLabel('Chọn file từ máy',{exact:true}).setInputFiles({name:`qa-reviewed-image-${randomUUID()}.png`,mimeType:'image/png',buffer:image});
  await page.getByRole('button',{name:'Tải file và bắt đầu',exact:true}).click();
  const search=page.getByRole('textbox',{name:'Tìm sản phẩm khác',exact:true});await expect(search).toBeVisible();await search.fill(group.name);
  await page.getByRole('button',{name:'Tìm',exact:true}).click();await page.getByRole('button',{name:`+ ${group.name}`,exact:true}).click();
  const confirmed=page.waitForResponse(response=>response.request().method()==='POST'&&response.url().endsWith('/confirm'));
  await page.getByRole('button',{name:'Xác nhận gán file',exact:true}).click();const confirmation=await confirmed;expect(confirmation.ok()).toBeTruthy();
  const detail=(await confirmation.json()).data,batchId=detail.batch.id,fileId=detail.items[0].file_id;
  const applying=page.waitForResponse(response=>response.request().method()==='POST'&&response.url().endsWith(`/${batchId}/apply`));
  await page.getByRole('button',{name:'Áp dụng 1 file đã xác nhận',exact:true}).click();const applied=await applying;expect(applied.ok()).toBeTruthy();
  const result=(await applied.json()).data;expect(result.applied).toBe(0);expect(result.pending_review).toBe(1);expect(result.errors).toEqual([]);
  const revisionId=result.items[0].applied_result[0].revision_id;expect(revisionId).toBeTruthy();
  const mediaResult=page.getByRole('status').filter({hasText:'Kết quả xử lý media'});await expect(mediaResult).toContainText('Đã gửi đề xuất gán ảnh chờ duyệt.');
  expect(await publicImages()).toEqual(before);await expect(page.locator('main')).not.toContainText(internal);
  const replay=await request.post(`${api}/song-thanh/media-batches/${batchId}/apply`,{headers:editorHeaders});expect(replay.ok()).toBeTruthy();expect((await replay.json()).data.pending_review).toBe(0);
  const revisions=await request.get(`${api}/song-thanh/product-groups/${group.id}/revisions`,{headers});expect((await revisions.json()).data.items).toHaveLength(1);
  const context=await browser.newContext({baseURL:process.env.ADMIN_BASE_URL});
  try{
    await context.addInitScript(auth=>sessionStorage.setItem('song-thanh-admin-auth',JSON.stringify(auth)),stored(admin));const reviewer=await context.newPage();await reviewer.goto(`/admin/product-groups/${group.id}?revision=${revisionId}`);
    const pending=reviewer.getByRole('region',{name:'Bản sửa sản phẩm',exact:true}).locator('details').filter({hasText:'Thay đổi chờ duyệt'}),diff=pending.getByRole('region',{name:'Đối chiếu thư viện ảnh',exact:true});
    await expect(diff.getByText(`Tệp: ${fileId}`,{exact:true})).toBeVisible();await expect(diff).not.toContainText(internal);
    await reviewer.setViewportSize({width:320,height:900});expect(await reviewer.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
    await pending.getByRole('button',{name:'Duyệt và công bố bản sửa',exact:true}).click();await reviewer.getByRole('button',{name:'Xác nhận công bố bản sửa',exact:true}).click();
    await expect.poll(async()=>(await publicImages()).some(image=>image.file_id===fileId)).toBe(true);
    let failedHistory=false;await page.route('**/song-thanh/media-batches',async route=>{if(route.request().method()==='GET'&&!failedHistory){failedHistory=true;await route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({ok:false,error:{code:'QA_HISTORY_OUTAGE',message:'Explicit history outage fixture'}})});}else await route.continue();});
    await page.reload();await expect(mediaResult).toContainText('Đã duyệt và gán ảnh.');await expect(mediaResult).not.toContainText('chờ duyệt');await expect(page.getByRole('alert',{name:'Không tải được danh sách lượt media',exact:true})).toBeVisible();await page.getByRole('button',{name:'Tải lại danh sách lượt',exact:true}).click();await expect(page.getByRole('alert',{name:'Không tải được danh sách lượt media',exact:true})).toHaveCount(0);
    await page.setViewportSize({width:320,height:900});expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
    await mediaResult.screenshot({path:resolve('../tmp/nia-qa/media-product-revision-mobile.png')});
    const identity=(await(await request.get(`${api}/song-thanh/product-variants/${variant.id}`,{headers})).json()).data.product_variant;expect(identity.model_code).toBe(model);expect(identity.sku).toBe(internal);
    expect(aiRequests).toEqual([]);expect(errors).toEqual([]);
  }finally{await context.close();}
});

async function fixture(request:APIRequestContext,highlights=false,extraPermissions:string[]=[]){
  const admin=await getQaAuth(request,api),headers={Authorization:`Bearer ${admin.access_token}`},token=randomUUID();
  const catalog=await request.get(`${api}/public/product-groups?page_size=1`);expect(catalog.ok()).toBeTruthy();
  const original=(await catalog.json()).data.items[0],source=(await (await request.get(`${api}/public/product-groups/${original.slug}`)).json()).data.product_group;
  const created=await request.post(`${api}/song-thanh/product-groups`,{headers,data:{name:`QA attribute revision ${token}`,slug:`qa-attribute-${token}`,category_id:source.category_id,brand_id:source.brand_id,thumbnail_file_id:source.thumbnail_file_id}});expect(created.status()).toBe(201);const group=(await created.json()).data.product_group;
  const model=`Maker-001-AbC-${token}-100W/220-240V-${'LongModel'.repeat(4)}`,internal=`PRIVATE-SKU-${token}`;
  const createdVariant=await request.post(`${api}/song-thanh/product-variants`,{headers,data:{product_group_id:group.id,model_code:model,sku:internal,variant_name:'QA approved attribute model',detailed_description:'Approved description',public_price_mode:'contact_for_quote'}});expect(createdVariant.status()).toBe(201);const variant=(await createdVariant.json()).data.product_variant;
  let attributeId='';
  for(const [attribute_name,attribute_value]of [['Công suất','100 W'],['PF','0.95']]){
    const response=await request.post(`${api}/song-thanh/product-variants/${variant.id}/attributes`,{headers,data:{attribute_name,attribute_value}});expect(response.status()).toBe(201);if(attribute_name==='Công suất')attributeId=(await response.json()).data.attribute.id;
  }
  const currentGroup=(await (await request.get(`${api}/song-thanh/product-groups/${group.id}`,{headers})).json()).data.product_group;
  expect((await request.put(`${api}/song-thanh/product-groups/${group.id}`,{headers,data:{review_status:'approved',publish_status:'published',expected_updated_at:currentGroup.updated_at}})).ok()).toBeTruthy();
  const currentVariant=(await (await request.get(`${api}/song-thanh/product-variants/${variant.id}`,{headers})).json()).data.product_variant;
  expect((await request.put(`${api}/song-thanh/product-variants/${variant.id}`,{headers,data:{review_status:'approved',publish_status:'published',expected_updated_at:currentVariant.updated_at}})).ok()).toBeTruthy();
  const role=await request.post(`${api}/song-thanh/admin-roles`,{headers,data:{name:`QA attribute editor ${token}`}});expect(role.status()).toBe(201);const roleId=(await role.json()).data.role.id;
  expect((await request.put(`${api}/song-thanh/admin-roles/${roleId}/permissions`,{headers,data:{permission_codes:['product_group.read','product_variant.read','product_variant.update',...(highlights?['product_group.update']:[]),...extraPermissions]}})).ok()).toBeTruthy();
  const email=`attribute-editor-${token}@qa.invalid`,password=`Fixture!${randomUUID()}`;
  expect((await request.post(`${api}/song-thanh/admin-users`,{headers,data:{display_name:'QA attribute editor',email,temporary_password:password,role_ids:[roleId]}})).status()).toBe(201);
  const login=await loginQaActor(request,api,email,password);expect(login.ok(),`Fixture login HTTP ${login.status()}`).toBeTruthy();const editor=(await login.json()).data as QaAuth,editorHeaders={Authorization:`Bearer ${editor.access_token}`};
  expect(editor.permissions).not.toContain('technical_document.read');if(!highlights)expect(editor.permissions).not.toContain('product_group.update');
  return{admin,headers,group,variant,model,internal,attributeId,roleId,editor,editorHeaders};
}

test('B5-10/12/13/15 / E2E-02 a model attribute stays public at its approved value until another reviewer publishes; stale editor input survives a real conflict',async({page,browser,request})=>{
  const {admin,headers,group,variant,model,internal,attributeId,roleId,editor,editorHeaders}=await fixture(request);
  const publicFacts=async()=>{const response=await request.post(`${api}/public/product-comparison/resolve`,{data:{items:[{scope:'variant',id:variant.id}]}});expect(response.ok()).toBeTruthy();return(await response.json()).data;};
  const power=async()=>{const facts=await publicFacts();return facts.rows.find((row:{key:string})=>row.key.startsWith('meaning:active_power:')).cells[0].text;};
  expect(await power()).toBe('100 W');
  const forbiddenReads:string[]=[];page.on('response',response=>{if(response.status()===403&&response.url().startsWith(`${api}/song-thanh/`))forbiddenReads.push(new URL(response.url()).pathname);});
  await page.addInitScript(auth=>sessionStorage.setItem('song-thanh-admin-auth',JSON.stringify(auth)),stored(editor));
  await page.goto(`/admin/product-groups/${group.id}?view=variants`);
  await page.locator('[data-variant-workspace-trigger="true"]').filter({hasText:model}).click();
  const modal=page.getByRole('dialog',{name:/Biến thể/}),row=modal.getByRole('group',{name:'Thông số Công suất',exact:true});
  await row.getByRole('textbox',{name:'Giá trị thông số',exact:true}).fill('150 W');
  const submitted=page.waitForResponse(response=>response.request().method()==='PUT'&&response.url().endsWith(`/attributes/${attributeId}`));
  await row.getByRole('button',{name:'Lưu',exact:true}).click();const submittedResponse=await submitted;expect(submittedResponse.ok()).toBeTruthy();const revision=(await submittedResponse.json()).data.revision;
  expect(revision.status).toBe('pending_review');
  await expect(modal.getByText('Đã gửi thay đổi chờ duyệt. Bản công bố giữ nguyên; xem bản sửa ở mục Thông tin.',{exact:true})).toBeVisible();
  expect(await power()).toBe('100 W');
  expect((await request.post(`${api}/song-thanh/product-groups/${group.id}/revisions/${revision.id}/decision`,{headers:editorHeaders,data:{decision:'publish'}})).status()).toBe(403);
  const activity=await page.context().newPage();
  await activity.addInitScript(auth=>sessionStorage.setItem('song-thanh-admin-auth',JSON.stringify(auth)),stored(editor));
  await activity.goto('/admin/work');
  await expect(activity.getByRole('heading',{name:group.name,exact:true})).toBeVisible();
  const workList=async(view='mine')=>{const response=await request.get(`${api}/song-thanh/operations/work?source=product_revision&view=${view}&q=${encodeURIComponent(group.name)}`,{headers:editorHeaders});expect(response.ok()).toBeTruthy();return(await response.json()).data;};
  expect((await workList()).pagination.total).toBe(1);expect((await workList('blocked')).pagination.total).toBe(0);
  const notifications=async()=>{const response=await request.get(`${api}/song-thanh/operations/notifications?source=product_revision`,{headers:editorHeaders});expect(response.ok()).toBeTruthy();return(await response.json()).data;};
  await row.getByRole('textbox',{name:'Giá trị thông số',exact:true}).fill('200 W');
  const reviewerContext=await browser.newContext({baseURL:process.env.ADMIN_BASE_URL});
  try{
    await reviewerContext.addInitScript(auth=>sessionStorage.setItem('song-thanh-admin-auth',JSON.stringify(auth)),stored(admin));const reviewer=await reviewerContext.newPage();
    await reviewer.goto(`/admin/product-groups/${group.id}`);
    const review=reviewer.getByRole('region',{name:'Bản sửa sản phẩm',exact:true}).locator('details').filter({hasText:model});
    await expect(review.getByRole('region',{name:'Đối chiếu thông số biến thể',exact:true})).toBeVisible();
    await expect(review.getByText('100 W',{exact:true})).toBeVisible();await expect(review.getByText('150 W',{exact:true})).toBeVisible();await expect(review).not.toContainText(internal);
    await review.getByRole('button',{name:'Duyệt và công bố bản sửa',exact:true}).click();await reviewer.getByRole('button',{name:'Xác nhận công bố bản sửa',exact:true}).click();
    await expect.poll(power).toBe('150 W');
    expect((await workList('completed')).pagination.total).toBe(1);
    await expect.poll(async()=>(await notifications()).items.some((item:{source_record_id:string})=>item.source_record_id===revision.id)).toBe(true);
    const notification=(await notifications()).items.find((item:{source_record_id:string})=>item.source_record_id===revision.id);
    await activity.goto('/admin/notifications');await expect(activity.getByTestId('notification-card').filter({hasText:group.name})).toBeVisible();
    const facts=await publicFacts();expect(facts.rows.some((row:{cells:Array<{text:string}>})=>row.cells[0].text==='0.95')).toBe(true);expect(facts.items[0].model_code).toBe(model);
    const failed=page.waitForResponse(response=>response.request().method()==='PUT'&&response.url().endsWith(`/attributes/${attributeId}`));await row.getByRole('button',{name:'Lưu',exact:true}).click();expect((await failed).status()).toBe(409);
    await expect(row.getByRole('textbox',{name:'Giá trị thông số',exact:true})).toHaveValue('200 W');await expect(modal.getByRole('alert')).toBeVisible();expect(await power()).toBe('150 W');
    const replay=await request.post(`${api}/song-thanh/product-groups/${group.id}/revisions/${revision.id}/decision`,{headers,data:{decision:'publish'}});expect(replay.ok()).toBeTruthy();expect((await replay.json()).data.replayed).toBe(true);
    const saved=(await (await request.get(`${api}/song-thanh/product-variants/${variant.id}`,{headers})).json()).data.product_variant;expect(saved.sku).toBe(internal);expect(saved.model_code).toBe(model);expect(saved.publish_status).toBe('published');
    expect(forbiddenReads).toEqual([]);
    expect((await request.put(`${api}/song-thanh/admin-roles/${roleId}/permissions`,{headers,data:{permission_codes:['product_group.read']}})).ok()).toBeTruthy();
    await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
    await expect(page.getByRole('dialog',{name:/Biến thể/})).toHaveCount(0);await expect(page.getByText(model,{exact:false})).toHaveCount(0);
    await expect(activity.getByTestId('notification-card').filter({hasText:group.name})).toHaveCount(0);
    expect((await workList('completed')).pagination.total).toBe(0);expect((await notifications()).items).toHaveLength(0);
    expect((await request.put(`${api}/song-thanh/operations/notifications/${notification.id}`,{headers:editorHeaders,data:{read:true}})).status()).toBe(404);
    expect((await request.post(`${api}/song-thanh/operations/notifications/read-all`,{headers:editorHeaders,data:{source:'product_revision'}})).ok()).toBeTruthy();
    const deniedRead=await request.get(`${api}/song-thanh/product-variants/${variant.id}/attributes`,{headers:editorHeaders});expect([401,403]).toContain(deniedRead.status());
    await review.locator('summary').click();
    for(const width of [320,375,390,1024,1440]){await reviewer.setViewportSize({width,height:900});await expect(review.getByRole('region',{name:'Đối chiếu thông số biến thể',exact:true})).toBeVisible();expect(await reviewer.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);for(const value of ['100 W','150 W']){const box=await review.getByText(value,{exact:true}).boundingBox();expect(box).not.toBeNull();expect(box!.x).toBeGreaterThanOrEqual(0);expect(box!.x+box!.width).toBeLessThanOrEqual(width);}}
    await reviewer.setViewportSize({width:320,height:900});await review.getByRole('region',{name:'Đối chiếu thông số biến thể',exact:true}).screenshot({path:resolve('../tmp/nia-qa/product-child-revision-mobile.png')});
    await activity.close();
  }finally{await reviewerContext.close();}
});

test('B5-10/12/13 variant content uses a reviewed diff, retains manufacturer model and protects stale editor input',async({page,browser,request})=>{
  const {admin,headers,group,variant,model,internal,editor,editorHeaders}=await fixture(request);
  const publicVariant=async()=>{const response=await request.get(`${api}/public/product-groups/${group.slug}`);expect(response.ok()).toBeTruthy();return(await response.json()).data.variants.find((row:{id:string})=>row.id===variant.id);};
  expect((await publicVariant()).detailed_description).toBe('Approved description');
  await page.addInitScript(auth=>sessionStorage.setItem('song-thanh-admin-auth',JSON.stringify(auth)),stored(editor));
  await page.goto(`/admin/product-groups/${group.id}?view=variants`);await page.locator('[data-variant-workspace-trigger="true"]').filter({hasText:model}).click();
  const modal=page.getByRole('dialog',{name:/Biến thể/}),description=modal.getByRole('textbox',{name:/^Mô tả chi tiết riêng/});
  await expect(description).toHaveValue('Approved description');await description.fill('Proposed description from editor');
  const save=page.waitForResponse(response=>response.request().method()==='PUT'&&response.url().endsWith(`/product-variants/${variant.id}`));await modal.getByRole('button',{name:'Lưu biến thể',exact:true}).click();const saved=await save;expect(saved.ok()).toBeTruthy();
  const revision=(await saved.json()).data.revision;expect(revision.status).toBe('pending_review');expect((await publicVariant()).detailed_description).toBe('Approved description');
  await expect(modal.getByRole('status')).toContainText('Đã gửi thay đổi chờ duyệt');await description.fill('Unsaved next draft');
  expect((await request.post(`${api}/song-thanh/product-groups/${group.id}/revisions/${revision.id}/decision`,{headers:editorHeaders,data:{decision:'publish'}})).status()).toBe(403);
  const context=await browser.newContext({baseURL:process.env.ADMIN_BASE_URL});
  try{
    await context.addInitScript(auth=>sessionStorage.setItem('song-thanh-admin-auth',JSON.stringify(auth)),stored(admin));const reviewer=await context.newPage();await reviewer.goto(`/admin/product-groups/${group.id}`);
    const diff=reviewer.getByRole('region',{name:'Đối chiếu nội dung biến thể',exact:true});await expect(diff.getByText('Approved description',{exact:true})).toBeVisible();await expect(diff.getByText('Proposed description from editor',{exact:true})).toBeVisible();await expect(diff).toContainText(model);await expect(diff).not.toContainText(internal);
    await reviewer.getByRole('button',{name:'Duyệt và công bố bản sửa',exact:true}).click();await reviewer.getByRole('button',{name:'Xác nhận công bố bản sửa',exact:true}).click();
    await expect.poll(async()=>(await publicVariant()).detailed_description).toBe('Proposed description from editor');
    const stale=page.waitForResponse(response=>response.request().method()==='PUT'&&response.url().endsWith(`/product-variants/${variant.id}`));await modal.getByRole('button',{name:'Lưu biến thể',exact:true}).click();expect((await stale).status()).toBe(409);await expect(description).toHaveValue('Unsaved next draft');await expect(modal.getByRole('alert')).toBeVisible();
    const current=(await (await request.get(`${api}/song-thanh/product-variants/${variant.id}`,{headers})).json()).data.product_variant;expect(current.sku).toBe(internal);expect(current.model_code).toBe(model);expect(current.publish_status).toBe('published');
    const details=reviewer.getByRole('region',{name:'Bản sửa sản phẩm',exact:true}).locator('details').filter({hasText:model});await details.locator('summary').click();await reviewer.setViewportSize({width:320,height:900});expect(await reviewer.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);await diff.screenshot({path:resolve('../tmp/nia-qa/product-child-metadata-mobile.png')});
  }finally{await context.close();}
});

test('an editor and reviewer deliberately deactivate a published model while manufacturer model and legacy identity stay intact',async({request})=>{
  const {headers,editorHeaders,group,variant,model,internal}=await fixture(request);
  for(const own of [headers,editorHeaders]){
    let before=(await(await request.get(`${api}/song-thanh/product-variants/${variant.id}`,{headers:own})).json()).data.product_variant;
    if(before.status==='inactive'){
      const restored=await request.put(`${api}/song-thanh/product-variants/${variant.id}`,{headers,data:{status:'active',review_status:'approved',publish_status:'published',expected_fingerprint:before.edit_fingerprint,expected_updated_at:before.updated_at}});expect(restored.ok()).toBeTruthy();before=(await restored.json()).data.product_variant;
    }
    const hidden=await request.put(`${api}/song-thanh/product-variants/${variant.id}`,{headers:own,data:{status:'inactive',expected_fingerprint:before.edit_fingerprint,expected_updated_at:before.updated_at}});expect(hidden.ok()).toBeTruthy();expect((await hidden.json()).data.revision).toBeUndefined();
    const current=(await(await request.get(`${api}/song-thanh/product-variants/${variant.id}`,{headers})).json()).data.product_variant;
    expect(current.status).toBe('inactive');expect(current.publish_status).toBe('unpublished');expect(current.model_code).toBe(model);expect(current.sku).toBe(internal);expect(current.detailed_description).toBe('Approved description');
    const publicResponse=await request.get(`${api}/public/product-groups/${group.slug}`);expect(publicResponse.ok()).toBeTruthy();expect((await publicResponse.json()).data.variants.some((row:{id:string})=>row.id===variant.id)).toBe(false);
  }
});

test('manual and sourced highlights preserve public values until review; a changed raw source blocks publication and stale UI drafts survive',async({page,browser,request})=>{
  const {admin,headers,editor,editorHeaders,group,variant,model,internal,attributeId,roleId}=await fixture(request,true);
  const publicHighlights=async()=>{const response=await request.get(`${api}/public/product-groups/${group.slug}`);expect(response.ok()).toBeTruthy();return(await response.json()).data.variants.find((row:{id:string})=>row.id===variant.id).highlight_specs as Array<{display_label:string;display_value:string}>;};
  const open=async()=>{await page.goto(`/admin/product-groups/${group.id}?view=variants`);await page.locator('[data-variant-workspace-trigger="true"]').filter({hasText:model}).click();};
  await page.addInitScript(auth=>sessionStorage.setItem('song-thanh-admin-auth',JSON.stringify(auth)),stored(editor));await open();
  const modal=page.getByRole('dialog',{name:/Biến thể/});
  await modal.getByRole('textbox',{name:'Nhãn thông số nổi bật mới',exact:true}).fill('Vật liệu');
  await modal.getByRole('textbox',{name:'Giá trị thông số nổi bật mới',exact:true}).fill('Steel');
  const created=page.waitForResponse(response=>response.request().method()==='POST'&&response.url().endsWith('/highlight-specs'));await modal.getByRole('button',{name:'Thêm thủ công',exact:true}).click();const createdResponse=await created;expect(createdResponse.status()).toBe(201);const first=(await createdResponse.json()).data.revision;expect(first.status).toBe('pending_review');
  await expect(modal.getByRole('status')).toContainText('Đã gửi thay đổi chờ duyệt');expect(await publicHighlights()).toEqual([]);
  const context=await browser.newContext({baseURL:process.env.ADMIN_BASE_URL});
  try{
    await context.addInitScript(auth=>sessionStorage.setItem('song-thanh-admin-auth',JSON.stringify(auth)),stored(admin));const reviewer=await context.newPage();
    const load=async()=>reviewer.goto(`/admin/product-groups/${group.id}`);
    const publish=async()=>{const pending=reviewer.getByRole('region',{name:'Bản sửa sản phẩm',exact:true}).locator('details').filter({hasText:'Thay đổi chờ duyệt'});await pending.getByRole('button',{name:'Duyệt và công bố bản sửa',exact:true}).click();await reviewer.getByRole('button',{name:'Xác nhận công bố bản sửa',exact:true}).click();await expect(pending).toHaveCount(0);};
    await load();const diff=reviewer.getByRole('region',{name:'Đối chiếu thông số nổi bật',exact:true});await expect(diff.getByText('Steel',{exact:true})).toBeVisible();await expect(diff).toContainText(model);await expect(diff).not.toContainText(internal);
    for(const width of [320,375,390,1024,1440]){await reviewer.setViewportSize({width,height:900});expect(await reviewer.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);const box=await diff.getByText('Steel',{exact:true}).boundingBox();expect(box!.x+box!.width).toBeLessThanOrEqual(width);}
    await reviewer.setViewportSize({width:320,height:900});await diff.screenshot({path:resolve('../tmp/nia-qa/product-child-highlight-mobile.png')});
    await publish();await expect.poll(async()=>(await publicHighlights()).map(row=>row.display_value)).toEqual(['Steel']);
    await open();let highlight=modal.getByRole('group',{name:'Nổi bật Vật liệu',exact:true});await highlight.getByRole('button',{name:'Sửa nhãn và giá trị',exact:true}).click();
    await highlight.getByRole('textbox',{name:'Giá trị thông số nổi bật',exact:true}).fill('Brass');
    const changed=page.waitForResponse(response=>response.request().method()==='PUT'&&response.url().includes('/highlight-specs/'));await highlight.getByRole('button',{name:'Lưu',exact:true}).click();expect((await changed).ok()).toBeTruthy();await expect(modal.getByRole('status')).toContainText('Đã gửi thay đổi chờ duyệt');expect((await publicHighlights())[0].display_value).toBe('Steel');
    await highlight.getByRole('textbox',{name:'Giá trị thông số nổi bật',exact:true}).fill('Unsaved Bronze');
    await load();const updateDiff=reviewer.getByRole('region',{name:'Bản sửa sản phẩm',exact:true}).locator('details').filter({hasText:'Thay đổi chờ duyệt'}).getByRole('region',{name:'Đối chiếu thông số nổi bật',exact:true});await expect(updateDiff.getByText('Steel',{exact:true})).toBeVisible();await expect(updateDiff.getByText('Brass',{exact:true})).toBeVisible();await publish();await expect.poll(async()=>(await publicHighlights())[0].display_value).toBe('Brass');
    const stale=page.waitForResponse(response=>response.request().method()==='PUT'&&response.url().includes('/highlight-specs/'));await highlight.getByRole('button',{name:'Lưu',exact:true}).click();expect((await stale).status()).toBe(409);await expect(highlight.getByRole('textbox',{name:'Giá trị thông số nổi bật',exact:true})).toHaveValue('Unsaved Bronze');await expect(modal.getByRole('alert')).toBeVisible();
    await open();const power=modal.getByRole('group',{name:'Thông số Công suất',exact:true});
    const sourced=page.waitForResponse(response=>response.request().method()==='POST'&&response.url().endsWith('/highlight-specs'));await power.getByRole('button',{name:'Đưa lên',exact:true}).click();const sourcedResponse=await sourced;expect(sourcedResponse.ok()).toBeTruthy();const sourceRevision=(await sourcedResponse.json()).data.revision;expect(sourceRevision.status).toBe('pending_review');await expect(modal.getByRole('status')).toContainText('Đã gửi thay đổi chờ duyệt');expect((await publicHighlights()).map(row=>row.display_value)).toEqual(['Brass']);
    const attributes=(await(await request.get(`${api}/song-thanh/product-variants/${variant.id}/attributes`,{headers:editorHeaders})).json()).data;
    const raw=await request.put(`${api}/song-thanh/product-variants/${variant.id}/attributes/${attributeId}`,{headers:editorHeaders,data:{attribute_value:'150 W',expected_fingerprint:attributes.edit_fingerprint}});expect(raw.ok()).toBeTruthy();const rawRevision=(await raw.json()).data.revision;
    expect((await request.post(`${api}/song-thanh/product-groups/${group.id}/revisions/${rawRevision.id}/decision`,{headers,data:{decision:'publish'}})).ok()).toBeTruthy();
    expect((await request.post(`${api}/song-thanh/product-groups/${group.id}/revisions/${sourceRevision.id}/decision`,{headers,data:{decision:'publish'}})).status()).toBe(409);
    const work=await request.get(`${api}/song-thanh/operations/work?source=product_revision&view=blocked&q=${encodeURIComponent(group.name)}`,{headers:editorHeaders});expect((await work.json()).data.pagination.total).toBe(1);
    await load();const blocked=reviewer.getByRole('region',{name:'Bản sửa sản phẩm',exact:true}).locator('details').filter({hasText:'Thay đổi chờ duyệt'});await expect(blocked).toContainText('Bản công bố đã thay đổi');await expect(blocked.getByRole('button',{name:'Duyệt và công bố bản sửa',exact:true})).toBeDisabled();
    expect((await publicHighlights()).map(row=>row.display_value)).toEqual(['Brass']);
    expect((await request.put(`${api}/song-thanh/admin-roles/${roleId}/permissions`,{headers,data:{permission_codes:['product_group.read','product_group.update']}})).ok()).toBeTruthy();
    expect((await request.get(`${api}/song-thanh/product-groups/${group.id}/highlight-specs?variant_id=${variant.id}`,{headers:editorHeaders})).status()).toBe(403);
    const current=(await(await request.get(`${api}/song-thanh/product-variants/${variant.id}`,{headers})).json()).data.product_variant;expect(current.model_code).toBe(model);expect(current.sku).toBe(internal);
  }finally{await context.close();}
});

test('published gallery edits retain public images until a second actor approves, preserve stale drafts and hide model-bound snapshots after revoke',async({page,browser,request})=>{
  const {admin,headers,editor,editorHeaders,group,variant,model,internal,roleId}=await fixture(request,true);
  const sharp:typeof import('sharp').default=createRequire(resolve('../api/package.json'))('sharp');
  const image=await sharp({create:{width:16,height:16,channels:3,background:{r:40,g:80,b:120}}}).png().toBuffer();
  const uploaded=await request.post(`${api}/song-thanh/files/upload`,{headers,multipart:{purpose:'product_image',file:{name:`qa-gallery-${randomUUID()}.png`,mimeType:'image/png',buffer:image}}});expect(uploaded.ok()).toBeTruthy();
  const second=(await uploaded.json()).data.file.id;expect(second).toBeTruthy();
  const images=[{file_id:group.thumbnail_file_id,product_variant_id:null,alt_text:'Approved shared image'},{file_id:second,product_variant_id:variant.id,alt_text:'Approved model image'}];
  const current=await request.get(`${api}/song-thanh/product-groups/${group.id}/images`,{headers});expect(current.ok()).toBeTruthy();
  const seed=await request.put(`${api}/song-thanh/product-groups/${group.id}/images`,{headers,data:{images,expected_fingerprint:(await current.json()).data.edit_fingerprint}});expect(seed.ok()).toBeTruthy();const seedRevision=(await seed.json()).data.revision;
  expect((await request.post(`${api}/song-thanh/product-groups/${group.id}/revisions/${seedRevision.id}/decision`,{headers,data:{decision:'publish'}})).ok()).toBeTruthy();
  const publicImages=async()=>{const result=await request.get(`${api}/public/product-groups/${group.slug}`);expect(result.ok()).toBeTruthy();return(await result.json()).data.images as Array<{file_id:string;alt_text:string}>;};
  expect((await publicImages()).map(image=>image.alt_text)).toEqual(['Approved shared image','Approved model image']);
  let failInitialGallery=true;
  await page.route(`${api}/song-thanh/product-groups/${group.id}/images`,async route=>{
    if(route.request().method()==='GET'&&failInitialGallery){failInitialGallery=false;return route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({error:{code:'QA_GALLERY_READ_UNAVAILABLE',message:'Fixture temporarily unavailable'}})});}
    await route.continue();
  });
  await page.addInitScript(auth=>sessionStorage.setItem('song-thanh-admin-auth',JSON.stringify(auth)),stored(editor));await page.goto(`/admin/product-groups/${group.id}`);
  const gallery=page.getByRole('region',{name:'Thư viện ảnh sản phẩm',exact:true});
  await expect(page.getByText('Không tải được thư viện ảnh',{exact:true})).toBeVisible();await page.getByRole('dialog').getByRole('alert').getByRole('button',{name:'Đóng',exact:true}).click();
  await expect(gallery.getByRole('button',{name:'Thêm ảnh vào thư viện',exact:true})).toBeDisabled();await expect(gallery.getByRole('button',{name:'Lưu thư viện',exact:true})).toHaveCount(0);
  await gallery.getByRole('button',{name:'Tải lại thư viện',exact:true}).click();await expect(gallery.getByRole('textbox',{name:'Mô tả ảnh 1',exact:true})).toHaveValue('Approved shared image');
  await gallery.getByRole('textbox',{name:'Mô tả ảnh 1',exact:true}).fill('Proposed shared image');
  const saved=page.waitForResponse(response=>response.request().method()==='PUT'&&response.url().endsWith(`/product-groups/${group.id}/images`));await gallery.getByRole('button',{name:'Lưu thư viện',exact:true}).click();const savedResponse=await saved;expect(savedResponse.ok()).toBeTruthy();const revision=(await savedResponse.json()).data.revision;
  await expect(page.getByText('Đã gửi thư viện ảnh chờ duyệt',{exact:true})).toBeVisible();expect((await publicImages())[0].alt_text).toBe('Approved shared image');
  await page.getByRole('dialog').getByRole('status').getByRole('button',{name:'Đóng',exact:true}).click();
  await gallery.getByRole('textbox',{name:'Mô tả ảnh 1',exact:true}).fill('Unsaved next image draft');
  const reviewerContext=await browser.newContext({baseURL:process.env.ADMIN_BASE_URL});
  try{
    await reviewerContext.addInitScript(auth=>sessionStorage.setItem('song-thanh-admin-auth',JSON.stringify(auth)),stored(admin));const reviewer=await reviewerContext.newPage();await reviewer.goto(`/admin/product-groups/${group.id}`);
    const pending=reviewer.getByRole('region',{name:'Bản sửa sản phẩm',exact:true}).locator('details').filter({hasText:'Thay đổi chờ duyệt'}),diff=pending.getByRole('region',{name:'Đối chiếu thư viện ảnh',exact:true});
    await expect(diff.getByText('Mô tả: Approved shared image',{exact:true})).toBeVisible();await expect(diff.getByText('Mô tả: Proposed shared image',{exact:true})).toBeVisible();await expect(diff).not.toContainText(internal);
    for(const width of [320,375,390,1024,1440]){await reviewer.setViewportSize({width,height:900});expect(await reviewer.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);for(const alt of ['Approved shared image','Proposed shared image']){const box=await diff.getByText(`Mô tả: ${alt}`,{exact:true}).boundingBox();expect(box!.x+box!.width).toBeLessThanOrEqual(width);}}
    await reviewer.setViewportSize({width:320,height:900});await diff.screenshot({path:resolve('../tmp/nia-qa/product-gallery-revision-mobile.png')});
    await pending.getByRole('button',{name:'Duyệt và công bố bản sửa',exact:true}).click();await reviewer.getByRole('button',{name:'Xác nhận công bố bản sửa',exact:true}).click();await expect.poll(async()=>(await publicImages())[0].alt_text).toBe('Proposed shared image');
    const stale=page.waitForResponse(response=>response.request().method()==='PUT'&&response.url().endsWith(`/product-groups/${group.id}/images`));await gallery.getByRole('button',{name:'Lưu thư viện',exact:true}).click();expect((await stale).status()).toBe(409);await expect(gallery.getByRole('textbox',{name:'Mô tả ảnh 1',exact:true})).toHaveValue('Unsaved next image draft');
    const replay=await request.post(`${api}/song-thanh/product-groups/${group.id}/revisions/${revision.id}/decision`,{headers,data:{decision:'publish'}});expect((await replay.json()).data.replayed).toBe(true);
    expect((await request.put(`${api}/song-thanh/admin-roles/${roleId}/permissions`,{headers,data:{permission_codes:['product_group.read','product_group.update']}})).ok()).toBeTruthy();
    expect((await request.get(`${api}/song-thanh/product-groups/${group.id}/images`,{headers:editorHeaders})).status()).toBe(403);
    const hidden=await request.get(`${api}/song-thanh/product-groups/${group.id}/revisions`,{headers:editorHeaders});expect((await hidden.json()).data.items.some((item:{id:string})=>item.id===revision.id)).toBe(false);
    const identity=(await(await request.get(`${api}/song-thanh/product-variants/${variant.id}`,{headers})).json()).data.product_variant;expect(identity.model_code).toBe(model);expect(identity.sku).toBe(internal);
  }finally{await reviewerContext.close();}
});

import { test, expect } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { getQaAuth,loginQaActor } from './qaAuth';
import { postPublicQaFixture } from './publicQa';

const api = process.env.API_BASE_URL!;

for(const source of ['contact','quote'] as const)test(`${source}: a pending note waits for its committed version before the next status write`,async({page,request})=>{
  test.setTimeout(120_000);
  const auth=await getQaAuth(request,api),headers={Authorization:`Bearer ${auth.access_token}`};
  const group=source==='quote'?(await(await request.get(`${api}/public/product-groups?page_size=1`)).json()).data.items[0]:null;
  const fixture=await postPublicQaFixture(request,`/public/${source}-requests`,{full_name:`QA sequential ${source} ${randomUUID()}`,phone:'0901234567',email:`sequential-${randomUUID()}@qa.invalid`,message:'QA real note/status sequencing',...(group?{items:[{product_group_id:group.id,quantity:1}]}:{})});
  expect(fixture.status()).toBe(201);const id=(await fixture.json()).data[`${source}_request`].id,path=`/song-thanh/${source==='contact'?'contacts':'quotes'}/${id}`;
  await page.addInitScript(value=>sessionStorage.setItem('song-thanh-admin-auth',JSON.stringify({accessToken:value.access_token,refreshToken:value.refresh_token,user:value.user,roles:value.roles,permissions:value.permissions})),auth);
  await page.goto(`/admin/${source==='contact'?'contacts':'quotes'}/${id}`);
  let release!:()=>void,committed=false,noteVersion=0;
  const gate=new Promise<void>(resolve=>{release=resolve;});
  await page.route(`**${path}/internal-notes`,async route=>{
    const response=await route.fetch();expect(response.ok()).toBeTruthy();noteVersion=(await response.json()).data[source].version;committed=true;
    await gate;await route.fulfill({response});
  });
  const statuses:Array<{status:string;expected_version:number}>=[];
  page.on('request',r=>{if(r.method()==='PUT'&&r.url().endsWith(`${path}/status`))statuses.push(r.postDataJSON());});
  const note=`Saved note ${randomUUID()}`,status=page.getByRole('combobox',{name:'Trạng thái',exact:true});
  try{
    await page.getByPlaceholder('Ghi chú nội bộ...').fill(note);await page.getByRole('button',{name:'Gửi ghi chú',exact:true}).click();
    await expect.poll(()=>committed).toBe(true);
    await expect(status).toBeDisabled();await expect(page.getByPlaceholder('Ghi chú nội bộ...')).toBeDisabled();expect(statuses).toEqual([]);
    const noteResponse=page.waitForResponse(r=>r.url().endsWith(`${path}/internal-notes`));release();await noteResponse;
    await expect(status).toBeEnabled();
    const changed=page.waitForResponse(r=>r.request().method()==='PUT'&&r.url().endsWith(`${path}/status`));await status.selectOption('in_progress');expect((await changed).ok()).toBeTruthy();await expect(status).toHaveValue('in_progress');
    expect(statuses[0]).toEqual({status:'in_progress',expected_version:noteVersion});
    const done=page.waitForResponse(r=>r.request().method()==='PUT'&&r.url().endsWith(`${path}/status`));await status.selectOption('done');expect((await done).ok()).toBeTruthy();await expect(status).toHaveValue('done');
    expect(statuses[1]).toEqual({status:'done',expected_version:noteVersion+1});
    const detail=(await(await request.get(`${api}${path}`,{headers})).json()).data;expect(detail[source].status).toBe('done');expect(detail.internal_notes.filter((row:{note_text:string})=>row.note_text===note)).toHaveLength(1);
  }finally{release();}
});
test('empty public quotes reject while general consultation remains a real contact', async ({ request }) => {
  for (const items of [undefined, []]) {
    const result = await postPublicQaFixture(request,'/public/quote-requests',{ full_name: `QA empty quote ${randomUUID()}`, phone: '0901234567', email:`${randomUUID()}@qa.invalid`, items });
    expect(result.status()).toBe(400);
    const body = await result.json(); expect(body.error.code).toBe('VALIDATION_ERROR');
    expect(body.error.message).toMatch(/Liên hệ/i);
  }
  const result = await postPublicQaFixture(request,'/public/contact-requests',{ full_name: `QA consultation ${randomUUID()}`, phone: '0901234567', message: 'Cần tư vấn chung, chưa chọn sản phẩm.' });
  expect(result.status()).toBe(201);
});

test('confirmed human interaction survives refresh, cannot duplicate and never changes the request status', async ({ page, request }) => {
  const auth = await getQaAuth(request,api), headers = { Authorization: `Bearer ${auth.access_token}` };
  const response = await postPublicQaFixture(request,'/public/contact-requests',{ full_name: `QA interaction ${randomUUID()}`, phone: '0901234567', message: 'QA work timeline' });
  expect(response.status()).toBe(201); const id = (await response.json()).data.contact_request.id;
  await page.addInitScript(value => sessionStorage.setItem('song-thanh-admin-auth', JSON.stringify({accessToken:value.access_token,refreshToken:value.refresh_token,user:value.user,roles:value.roles,permissions:value.permissions})),auth);
  await page.goto(`/admin/contacts/${id}`);
  await page.getByText('Ghi nhận tương tác đã thực hiện', {exact:true}).click();
  const disclosure = page.getByRole('button', {name: 'Ghi nhận tương tác đã thực hiện', exact:true});
  await expect(disclosure).toHaveAttribute('aria-expanded', 'true');
  await expect(page.getByLabel('Thời điểm thực hiện (giờ địa phương của thiết bị)')).not.toHaveValue('');
  await page.getByLabel('Kênh tương tác',{exact:true}).selectOption('phone');
  await page.getByLabel('Kết quả tương tác',{exact:true}).selectOption('waiting_customer');
  const instant = new Date(Date.now()-60000);
  const local = new Date(instant.getTime()-instant.getTimezoneOffset()*60000).toISOString().slice(0,16);
  await page.getByLabel('Thời điểm thực hiện (giờ địa phương của thiết bị)',{exact:true}).fill(local);
  const summary = `QA cuộc trao đổi ${randomUUID()}`;
  await page.getByLabel('Tóm tắt trao đổi',{exact:true}).fill(summary);
  await page.getByLabel('Thông tin cần bổ sung',{exact:true}).fill('Công suất thực tế của tải');
  await page.getByLabel('Bước tiếp theo',{exact:true}).fill('Khách gửi thông số tải');
  await disclosure.click();
  await expect(page.getByLabel('Tóm tắt trao đổi')).toBeHidden();
  await disclosure.click();
  await expect(page.getByLabel('Tóm tắt trao đổi')).toHaveValue(summary);
  await expect(page.getByRole('button',{name:'Lưu tương tác',exact:true})).toBeDisabled();
  await page.getByLabel('Tôi xác nhận tương tác này đã thực sự diễn ra và thông tin trên là đúng.').check();
  const submitted = page.waitForRequest(r => r.method()==='POST' && r.url().endsWith(`/request-work/contact/${id}/interactions`));
  await page.getByRole('button',{name:'Lưu tương tác',exact:true}).click();
  const payload = (await submitted).postDataJSON();
  await expect(page.getByRole('list',{name:'Diễn biến yêu cầu'})).toContainText(summary);
  await page.reload();
  await expect(page.getByRole('list',{name:'Diễn biến yêu cầu'})).toContainText(summary);
  const retry = await request.post(`${api}/song-thanh/request-work/contact/${id}/interactions`,{headers,data:payload}); expect(retry.ok()).toBeTruthy(); expect((await retry.json()).data.replayed).toBe(true);
  const history = (await (await request.get(`${api}/song-thanh/request-work/contact/${id}/timeline`,{headers})).json()).data;
  expect(history.interactions.filter((row:{summary:string})=>row.summary===summary)).toHaveLength(1);
  const parent = (await (await request.get(`${api}/song-thanh/contacts/${id}`,{headers})).json()).data.contact; expect(parent.status).toBe('new');
  const changed = await request.put(`${api}/song-thanh/contacts/${id}/status`,{headers,data:{status:'in_progress',expected_version:parent.version}}); expect(changed.ok()).toBeTruthy();
  const stale = await request.put(`${api}/song-thanh/contacts/${id}/status`,{headers,data:{status:'done',expected_version:parent.version}}); expect(stale.status()).toBe(409);
  await page.setViewportSize({width:320,height:780});
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  await page.screenshot({path:resolve('../tmp/nia-qa/request-interaction-mobile.png'),fullPage:true});
});

test('a custom customer-only role sees no related request payload, count or source tab', async ({ page, request }) => {
  const admin = await getQaAuth(request,api), headers = { Authorization:`Bearer ${admin.access_token}` };
  const email=`privacy-${randomUUID()}@qa.invalid`,privacyName=`QA customer privacy ${randomUUID()}`;
  const submitted=await postPublicQaFixture(request,'/public/contact-requests',{full_name:privacyName,email,phone:'0901234567',message:'PRIVATE_CONTACT_WORK_PAYLOAD'});expect(submitted.status()).toBe(201);
  const contactId=(await submitted.json()).data.contact_request.id;
  const contact=(await (await request.get(`${api}/song-thanh/contacts/${contactId}`,{headers})).json()).data.contact;
  const group=(await (await request.get(`${api}/public/product-groups?page_size=1`)).json()).data.items[0];
  const quote=await postPublicQaFixture(request,'/public/quote-requests',{full_name:privacyName,email,phone:'0901234567',message:'PRIVATE_QUOTE_WORK_PAYLOAD',items:[{product_group_id:group.id,quantity:1}]});expect(quote.status()).toBe(201);
  const createdRole=await request.post(`${api}/song-thanh/admin-roles`,{headers,data:{name:`QA customer reader ${randomUUID()}`}});expect(createdRole.ok()).toBeTruthy();
  const roleId=(await createdRole.json()).data.role.id;
  expect((await request.put(`${api}/song-thanh/admin-roles/${roleId}/permissions`,{headers,data:{permission_codes:['customer.read']}})).ok()).toBeTruthy();
  const userEmail=`reader-${randomUUID()}@qa.invalid`,password=`Fixture!${randomUUID()}`;
  const createdUser=await request.post(`${api}/song-thanh/admin-users`,{headers,data:{display_name:'QA customer only',email:userEmail,temporary_password:password,role_ids:[roleId]}});expect(createdUser.status()).toBe(201);
  const login=await loginQaActor(request,api,userEmail,password);expect(login.ok()).toBeTruthy();const auth=(await login.json()).data;
  const ownHeaders={Authorization:`Bearer ${auth.access_token}`};
  const response=await request.get(`${api}/song-thanh/customers/${contact.customer_id}`,{headers:ownHeaders});expect(response.ok()).toBeTruthy();const safe=(await response.json()).data;
  expect(safe.contacts).toEqual([]);expect(safe.quotes).toEqual([]);expect(safe.interactions).toEqual([]);expect(safe.summary.contact_count).toBeNull();expect(safe.summary.quote_count).toBeNull();
  expect(JSON.stringify(safe)).not.toContain('PRIVATE_CONTACT_WORK_PAYLOAD');expect(JSON.stringify(safe)).not.toContain('PRIVATE_QUOTE_WORK_PAYLOAD');
  expect((await request.get(`${api}/song-thanh/contacts/${contactId}`,{headers:ownHeaders})).status()).toBe(403);
  expect((await request.get(`${api}/song-thanh/customers?source_kind=quote`,{headers:ownHeaders})).status()).toBe(403);
  await page.addInitScript(value=>sessionStorage.setItem('song-thanh-admin-auth',JSON.stringify({accessToken:value.access_token,refreshToken:value.refresh_token,user:value.user,roles:value.roles,permissions:value.permissions})),auth);
  await page.goto(`/admin/customers/${contact.customer_id}`);
  await expect(page.getByRole('heading',{name:privacyName,exact:true})).toBeVisible();
  await expect(page.getByRole('button',{name:/^Liên hệ/})).toHaveCount(0);await expect(page.getByRole('button',{name:/^Báo giá/})).toHaveCount(0);
  await expect(page.getByRole('main')).not.toContainText('PRIVATE_CONTACT_WORK_PAYLOAD');await expect(page.getByRole('main')).not.toContainText('PRIVATE_QUOTE_WORK_PAYLOAD');
});

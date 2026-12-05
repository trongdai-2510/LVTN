import {test,expect,type APIRequestContext} from '@playwright/test';
import {randomUUID} from 'node:crypto';
import {resolve} from 'node:path';
import {getQaAuth,loginQaActor,type QaAuth} from './qaAuth';

const api=process.env.API_BASE_URL!;
function stored(auth:QaAuth){return{accessToken:auth.access_token,refreshToken:auth.refresh_token,user:auth.user,roles:auth.roles,permissions:auth.permissions};}
async function fixture(request:APIRequestContext){
  const admin=await getQaAuth(request,api),headers={Authorization:`Bearer ${admin.access_token}`},token=randomUUID();
  const created=await request.post(`${api}/song-thanh/customers`,{headers,data:{full_name:`QA customer ${token}`,phone:'0901234567',company_name:'Original company',email:`${token}@qa.invalid`}});expect(created.status()).toBe(201);const customer=(await created.json()).data;
  const role=await request.post(`${api}/song-thanh/admin-roles`,{headers,data:{name:`QA customer writer ${token}`}});expect(role.status()).toBe(201);const roleId=(await role.json()).data.role.id;
  const codes=['customer.read','customer.create','customer.update','customer.archive','customer.restore'];expect((await request.put(`${api}/song-thanh/admin-roles/${roleId}/permissions`,{headers,data:{permission_codes:codes}})).ok()).toBeTruthy();
  const email=`customer-writer-${token}@qa.invalid`,password=`Fixture!${randomUUID()}`;expect((await request.post(`${api}/song-thanh/admin-users`,{headers,data:{display_name:'QA customer writer',email,temporary_password:password,role_ids:[roleId]}})).status()).toBe(201);
  const login=await loginQaActor(request,api,email,password);expect(login.ok()).toBeTruthy();const editor=(await login.json()).data as QaAuth;
  return{admin,headers,roleId,customer,editor,editorHeaders:{Authorization:`Bearer ${editor.access_token}`}};
}

test('customer conflict retains the draft, compares fresh values and gates every mutation while the actual save commits',async({page,request})=>{
  const {headers,customer,editor,editorHeaders}=await fixture(request),id=customer.customer.id;
  const pageErrors:string[]=[];page.on('pageerror',error=>pageErrors.push(error.message));
  await page.addInitScript(auth=>sessionStorage.setItem('song-thanh-admin-auth',JSON.stringify(auth)),stored(editor));await page.goto(`/admin/customers/${id}`);
  await page.getByRole('button',{name:'Sửa thông tin',exact:true}).click();await page.getByRole('textbox',{name:'Họ và tên',exact:true}).fill('My retained customer draft');
  const external=await request.put(`${api}/song-thanh/customers/${id}`,{headers,data:{company_name:'Concurrent company',expected_fingerprint:customer.customer_edit_fingerprint}});expect(external.ok()).toBeTruthy();
  const stale=page.waitForResponse(response=>response.request().method()==='PUT'&&response.url().endsWith(`/customers/${id}`));await page.getByRole('button',{name:'Lưu thay đổi',exact:true}).click();expect((await stale).status()).toBe(409);
  await expect(page.getByRole('textbox',{name:'Họ và tên',exact:true})).toHaveValue('My retained customer draft');await expect(page.getByRole('button',{name:'Lưu thay đổi',exact:true})).toBeDisabled();
  await page.getByRole('button',{name:'Tải phiên bản mới, giữ bản nhập',exact:true}).click();
  const diff=page.getByRole('region',{name:'Đối chiếu hồ sơ khách hàng',exact:true});await expect(diff).toContainText('Hiện tại: Concurrent company');await expect(diff).toContainText('Đang nhập: Original company');
  await page.getByRole('textbox',{name:'Công ty',exact:true}).fill('Concurrent company');
  let release!:()=>void,committed!:()=>void;
  const resume=new Promise<void>(resolve=>{release=resolve;}),saved=new Promise<void>(resolve=>{committed=resolve;});
  await page.route(`${api}/song-thanh/customers/${id}`,async route=>{
    if(route.request().method()!=='PUT')return route.continue();
    const response=await route.fetch();expect(response.ok()).toBeTruthy();committed();await resume;await route.fulfill({response});
  });
  try{
    await page.getByRole('button',{name:'Lưu thay đổi',exact:true}).click();await saved;
    await expect(page.getByRole('button',{name:'Đang lưu...',exact:true})).toBeDisabled();await expect(page.getByRole('button',{name:'Lưu trữ',exact:true})).toBeDisabled();
    await expect(page.getByRole('textbox',{name:'Họ và tên',exact:true})).toHaveAttribute('readonly','');
  }finally{release();}
  await expect(page.getByRole('button',{name:'Sửa thông tin',exact:true})).toBeVisible();
  const current=await request.get(`${api}/song-thanh/customers/${id}`,{headers:editorHeaders});expect(current.ok()).toBeTruthy();const value=(await current.json()).data;expect(value.customer.full_name).toBe('My retained customer draft');expect(value.customer.company_name).toBe('Concurrent company');expect(value.source_capabilities).toEqual([]);
  await page.getByRole('button',{name:'Lưu trữ',exact:true}).click();await expect(page.getByRole('button',{name:'Khôi phục',exact:true})).toBeVisible();
  await page.getByRole('button',{name:'Khôi phục',exact:true}).click();await expect(page.getByRole('button',{name:'Lưu trữ',exact:true})).toBeVisible();
  await page.setViewportSize({width:320,height:900});expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  await page.screenshot({path:resolve('../tmp/nia-qa/customer-mutation-mobile.png'),fullPage:true});expect(pageErrors).toEqual([]);
});

test('revoking customer mutation permissions removes form actions and rejects stale direct writes',async({page,request})=>{
  const {headers,customer,roleId,editor,editorHeaders}=await fixture(request),id=customer.customer.id;
  await page.addInitScript(auth=>sessionStorage.setItem('song-thanh-admin-auth',JSON.stringify(auth)),stored(editor));await page.goto(`/admin/customers/${id}`);await expect(page.getByRole('button',{name:'Sửa thông tin',exact:true})).toBeVisible();
  expect((await request.put(`${api}/song-thanh/admin-roles/${roleId}/permissions`,{headers,data:{permission_codes:['customer.read']}})).ok()).toBeTruthy();
  const denied=await request.put(`${api}/song-thanh/customers/${id}`,{headers:editorHeaders,data:{full_name:'Forbidden after revoke',expected_fingerprint:customer.customer_edit_fingerprint}});expect([401,403]).toContain(denied.status());
  await page.evaluate(()=>window.dispatchEvent(new Event('focus')));await expect(page.getByRole('button',{name:'Sửa thông tin',exact:true})).toHaveCount(0);await expect(page.getByRole('button',{name:'Lưu trữ',exact:true})).toHaveCount(0);
  const current=(await(await request.get(`${api}/song-thanh/customers/${id}`,{headers})).json()).data;expect(current.customer.full_name).toBe(customer.customer.full_name);
});

test('customer list lifecycle confirms its displayed snapshot and refuses an older dialog',async({page,request})=>{
  const {headers,customer,editor}=await fixture(request),id=customer.customer.id,email=customer.customer.email;
  await page.addInitScript(auth=>sessionStorage.setItem('song-thanh-admin-auth',JSON.stringify(auth)),stored(editor));await page.goto(`/admin/customers?q=${encodeURIComponent(email)}`);
  const row=page.getByRole('article').filter({hasText:email});await expect(row).toBeVisible();await row.locator('summary').click();await row.getByRole('button',{name:'Lưu trữ hồ sơ',exact:true}).click();
  const external=await request.put(`${api}/song-thanh/customers/${id}`,{headers,data:{company_name:'Changed after list confirmation',expected_fingerprint:customer.customer_edit_fingerprint}});expect(external.ok()).toBeTruthy();
  const archived=page.waitForResponse(response=>response.request().method()==='POST'&&response.url().endsWith(`/customers/${id}/archive`));await page.getByRole('dialog').getByRole('button',{name:'Lưu trữ',exact:true}).click();expect((await archived).status()).toBe(409);
  const current=(await(await request.get(`${api}/song-thanh/customers/${id}`,{headers})).json()).data;expect(current.customer.deleted_at).toBeNull();
  await page.reload();await expect(row).toContainText('Changed after list confirmation');await row.locator('summary').click();await row.getByRole('button',{name:'Lưu trữ hồ sơ',exact:true}).click();await page.getByRole('dialog').getByRole('button',{name:'Lưu trữ',exact:true}).click();await expect(row).toHaveCount(0);
});

import {test,expect,type APIRequestContext} from '@playwright/test';
import {randomUUID} from 'node:crypto';
import {resolve} from 'node:path';
import {getQaAuth,loginQaActor,type QaAuth} from './qaAuth';
import {postPublicQaFixture} from './publicQa';
const api=process.env.API_BASE_URL!;
async function fixture(request:APIRequestContext){
  const admin=await getQaAuth(request,api),headers={Authorization:`Bearer ${admin.access_token}`};
  const roleResponse=await request.post(`${api}/song-thanh/admin-roles`,{headers,data:{name:`QA work actor ${randomUUID()}`}});expect(roleResponse.ok()).toBeTruthy();const roleId=(await roleResponse.json()).data.role.id;
  const codes=['contact.read','contact.update_status','contact.assign'];
  expect((await request.put(`${api}/song-thanh/admin-roles/${roleId}/permissions`,{headers,data:{permission_codes:codes}})).ok()).toBeTruthy();
  const email=`operations-${randomUUID()}@qa.invalid`,password=`Fixture!${randomUUID()}`;
  const created=await request.post(`${api}/song-thanh/admin-users`,{headers,data:{display_name:'QA operations recipient',email,temporary_password:password,role_ids:[roleId]}});expect(created.ok()).toBeTruthy();
  const login=await loginQaActor(request,api,email,password);expect(login.ok()).toBeTruthy();const auth=(await login.json()).data as QaAuth;
  const title=`QA thao tác thật ${randomUUID()}`;
  const submitted=await postPublicQaFixture(request,'/public/contact-requests',{full_name:title,phone:'0901234567',message:'Tư vấn thử nghiệm theo trách nhiệm.'});expect(submitted.status()).toBe(201);const id=(await submitted.json()).data.contact_request.id;
  const detail=(await (await request.get(`${api}/song-thanh/contacts/${id}`,{headers})).json()).data;
  const recipient=detail.assignee_options.find((row:{email:string})=>row.email===email);expect(recipient).toBeTruthy();
  expect((await request.put(`${api}/song-thanh/contacts/${id}/assignee`,{headers,data:{assigned_to:recipient.id,expected_version:detail.contact.version}})).ok()).toBeTruthy();
  const own={Authorization:`Bearer ${auth.access_token}`};
  await expect.poll(async()=>((await (await request.get(`${api}/song-thanh/operations/notifications`,{headers:own})).json()).data.items as {source_record_id:string}[]).some(row=>row.source_record_id===id)).toBe(true);
  return{admin,headers,auth,own,id,title,roleId,codes};
}
function stored(auth:QaAuth){return{accessToken:auth.access_token,refreshToken:auth.refresh_token,user:auth.user,roles:auth.roles,permissions:auth.permissions};}
test('B7 SLA starts disabled, requires the company calendar and confirmation to activate, and rejects stale edits',async({page,request})=>{
  const admin=await getQaAuth(request,api),headers={Authorization:`Bearer ${admin.access_token}`};
  await page.addInitScript(value=>sessionStorage.setItem('song-thanh-admin-auth',JSON.stringify(value)),stored(admin));
  await page.goto('/admin/work');await page.getByText('Cấu hình thông báo và thời hạn',{exact:true}).click();
  const name=`QA disabled SLA ${randomUUID()}`;
  await page.getByLabel('Tên quy tắc',{exact:true}).fill(name);
  await expect(page.getByLabel('Bật quy tắc sau khi lưu bản nháp',{exact:true})).toBeDisabled();
  await page.getByLabel('Thời lượng (phút làm việc)',{exact:true}).fill('525600');
  await page.getByLabel('Chu kỳ nhắc (phút, tối thiểu 10)',{exact:true}).fill('60');
  await page.getByRole('button',{name:'Chọn thứ hai đến thứ sáu'}).click();
  await expect(page.getByLabel('Thứ hai',{exact:true})).toBeChecked();
  await expect(page.getByLabel('Chủ nhật',{exact:true})).not.toBeChecked();
  await page.getByRole('button',{name:'Thêm ngày nghỉ'}).click();
  await page.getByLabel('Ngày nghỉ 1',{exact:true}).fill('2030-01-01');
  await page.getByRole('button',{name:'Bỏ ngày nghỉ 1'}).click();
  await expect(page.getByLabel('Ngày nghỉ 1',{exact:true})).toHaveCount(0);
  await page.getByRole('button',{name:'Thêm ngày nghỉ'}).click();
  await page.getByLabel('Ngày nghỉ 1',{exact:true}).fill('2030-01-01');
  await page.getByLabel('Ca 1 bắt đầu',{exact:true}).fill('08:00');await page.getByLabel('Ca 1 kết thúc',{exact:true}).fill('17:00');
  await page.getByRole('button',{name:'Lưu bản nháp đang tắt',exact:true}).click();await expect(page.getByText('Đã lưu quy tắc đang tắt. Chưa phát sinh SLA hay thông báo từ quy tắc này.',{exact:true})).toBeVisible();
  const getRule=async()=>((await (await request.get(`${api}/song-thanh/operations/rules`,{headers})).json()).data.sla_rules as Array<{id:string;name:string;enabled:boolean;version:number;config:Record<string,unknown>}>).find(row=>row.name===name)!;
  let rule=await getRule();expect(rule.enabled).toBe(false);
  await expect(page.getByLabel('Ngày nghỉ 1',{exact:true})).toHaveValue('2030-01-01');
  expect(rule.config.calendar).toMatchObject({holidays:['2030-01-01'],weekdays:[1,2,3,4,5]});
  try{
    await page.getByLabel('Bật quy tắc sau khi lưu bản nháp',{exact:true}).check();await expect(page.getByRole('button',{name:'Lưu thay đổi quy tắc',exact:true})).toBeDisabled();
    await page.getByLabel('Tôi xác nhận lịch, thời lượng và trách nhiệm người nhận đã được thống nhất.',{exact:true}).check();
    await page.getByRole('button',{name:'Lưu thay đổi quy tắc',exact:true}).click();await expect(page.getByText('Đã lưu quy tắc đang bật.',{exact:true})).toBeVisible();
    rule=await getRule();expect(rule.enabled).toBe(true);expect(rule.version).toBe(2);
    const stale=await request.put(`${api}/song-thanh/operations/rules/sla/${rule.id}`,{headers,data:{rule:{...rule.config,enabled:false},expected_version:1}});expect(stale.status()).toBe(409);
    expect((await getRule()).enabled).toBe(true);
  }finally{rule=await getRule();if(rule.enabled)expect((await request.put(`${api}/song-thanh/operations/rules/sla/${rule.id}`,{headers,data:{rule:{...rule.config,enabled:false},expected_version:rule.version}})).ok()).toBeTruthy();}
});
test('B7 inbox persists read/archive independently of work, shows a real badge and handles mobile/keyboard',async({page,request})=>{
  const f=await fixture(request);
  await page.addInitScript(value=>sessionStorage.setItem('song-thanh-admin-auth',JSON.stringify(value)),stored(f.auth));
  await page.goto('/admin/notifications');
  const card=page.getByTestId('notification-card').filter({hasText:f.title});await expect(card).toBeVisible();
  await expect(page.getByRole('button',{name:'1 thông báo chưa đọc',exact:true})).toBeVisible();
  const before=(await (await request.get(`${api}/song-thanh/contacts/${f.id}`,{headers:f.own})).json()).data.contact;
  await card.getByRole('button',{name:'Đánh dấu đã đọc',exact:true}).click();await expect(card.getByRole('button',{name:'Đánh dấu chưa đọc',exact:true})).toBeVisible();
  await page.reload();await expect(page.getByTestId('notification-card').filter({hasText:f.title}).getByRole('button',{name:'Đánh dấu chưa đọc',exact:true})).toBeVisible();
  const after=(await (await request.get(`${api}/song-thanh/contacts/${f.id}`,{headers:f.own})).json()).data.contact;expect(after.status).toBe('new');expect(after.version).toBe(before.version);
  await page.getByTestId('notification-card').filter({hasText:f.title}).getByRole('button',{name:'Lưu trữ thông báo',exact:true}).click();await expect(page.getByTestId('notification-card').filter({hasText:f.title})).toHaveCount(0);
  await page.goto('/admin/work');await expect(page.getByRole('heading',{name:f.title,exact:true})).toBeVisible();
  await page.setViewportSize({width:320,height:780});expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  const bell=page.getByRole('button',{name:'Thông báo',exact:true});await bell.click();await expect(page.getByRole('region',{name:'Thông báo',exact:true})).toBeVisible();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);await page.keyboard.press('Escape');await expect(bell).toBeFocused();
  await page.screenshot({path:resolve('../tmp/nia-qa/operations-work-mobile.png'),fullPage:true});
});
test('B7 revoke removes saved notification titles/counts and source API access; SSE survives neither stale permissions nor another account',async({page,request})=>{
  const f=await fixture(request);await page.addInitScript(value=>sessionStorage.setItem('song-thanh-admin-auth',JSON.stringify(value)),stored(f.auth));
  await page.goto('/admin/notifications');await expect(page.getByTestId('notification-card').filter({hasText:f.title})).toBeVisible();
  expect((await request.put(`${api}/song-thanh/admin-roles/${f.roleId}/permissions`,{headers:f.headers,data:{permission_codes:['quote.read']}})).ok()).toBeTruthy();
  await expect(page.getByTestId('notification-card').filter({hasText:f.title})).toHaveCount(0);
  const list=await request.get(`${api}/song-thanh/operations/notifications`,{headers:f.own});expect(list.ok()).toBeTruthy();const body=(await list.json()).data;expect(body.items).toHaveLength(1);expect(body.items[0]).toMatchObject({source_module:'account',type:'account_permissions_changed',mandatory:true});expect(body.unread_count).toBe(1);expect(JSON.stringify(body)).not.toContain(f.title);
  expect((await request.get(`${api}/song-thanh/contacts/${f.id}`,{headers:f.own})).status()).toBe(403);
  await page.route('**/operations/stream',route=>route.abort());await page.reload();await expect(page.getByRole('heading',{name:'Thông báo',exact:true})).toBeVisible();await expect(page.getByRole('main')).not.toContainText(f.title);
});

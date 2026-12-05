import {test,expect,type Page} from '@playwright/test';
import {randomUUID} from 'node:crypto';
import {getQaAuth,type QaAuth} from './qaAuth';
import {postPublicQaFixture} from './publicQa';

const api=process.env.API_BASE_URL!;
async function authenticate(page:Page,auth:QaAuth){await page.addInitScript(value=>sessionStorage.setItem('song-thanh-admin-auth',JSON.stringify({accessToken:value.access_token,refreshToken:value.refresh_token,user:value.user,roles:value.roles,permissions:value.permissions})),auth);}
async function prepareInteraction(page:Page,summary:string){
  await page.getByText('Ghi nhận tương tác đã thực hiện',{exact:true}).click();
  const instant=new Date(Date.now()-60000),local=new Date(instant.getTime()-instant.getTimezoneOffset()*60000).toISOString().slice(0,16);
  await page.getByLabel('Thời điểm thực hiện (giờ địa phương của thiết bị)',{exact:true}).fill(local);
  await page.getByLabel('Tóm tắt trao đổi',{exact:true}).fill(summary);
  await page.getByLabel('Tôi xác nhận tương tác này đã thực sự diễn ra và thông tin trên là đúng.').check();
  await expect(page.getByRole('button',{name:'Lưu tương tác',exact:true})).toBeEnabled();
}

test('a committed pending note gates customer matching and interaction; a newer preview refreshes without losing the note draft',async({page,request})=>{
  test.setTimeout(120_000);
  const auth=await getQaAuth(request,api),headers={Authorization:`Bearer ${auth.access_token}`},token=randomUUID(),name=`QA cross forms ${token}`,digits=String(Date.now()).slice(-7);
  const profiles:Array<{id:string;phone:string;email:string}>=[];
  for(const [index,prefix]of ['090','091'].entries()){
    const phone=prefix+digits,email=`cross-${index}-${token}@qa.invalid`;
    const result=await request.post(`${api}/song-thanh/customers`,{headers,data:{full_name:name,phone,email}});expect(result.status()).toBe(201);profiles.push({id:(await result.json()).data.customer.id,phone,email});
  }
  const created=await postPublicQaFixture(request,'/public/contact-requests',{full_name:name,phone:profiles[0].phone,email:profiles[1].email,message:'QA contradictory identity'});expect(created.status()).toBe(201);const id=(await created.json()).data.contact_request.id,path=`/song-thanh/contacts/${id}`;
  await authenticate(page,auth);await page.goto(`/admin/contacts/${id}`);
  const panel=page.getByRole('region',{name:'Đối chiếu hồ sơ khách',exact:true}),confirm=panel.getByRole('checkbox'),resolve=panel.getByRole('button',{name:'Xác nhận liên kết hồ sơ',exact:true}),status=page.getByRole('combobox',{name:'Trạng thái',exact:true});
  await panel.getByRole('radio',{name:new RegExp(profiles[0].phone)}).check();await confirm.check();await expect(resolve).toBeEnabled();
  await prepareInteraction(page,'QA prepared human interaction');
  let releaseNote!:()=>void,noteCommitted=false,noteVersion=0;
  const noteGate=new Promise<void>(resolve=>{releaseNote=resolve;});
  await page.route(`**${path}/internal-notes`,async route=>{const response=await route.fetch();expect(response.ok()).toBeTruthy();noteVersion=(await response.json()).data.contact.version;noteCommitted=true;await noteGate;await route.fulfill({response});});
  let releaseParent!:()=>void,parentCaptured=false;
  const parentGate=new Promise<void>(resolve=>{releaseParent=resolve;});
  try{
    await page.getByPlaceholder('Ghi chú nội bộ...').fill('QA committed note');await page.getByRole('button',{name:'Gửi ghi chú',exact:true}).click();await expect.poll(()=>noteCommitted).toBe(true);
    await expect(resolve).toBeDisabled();await expect(page.getByRole('button',{name:'Lưu tương tác',exact:true})).toBeDisabled();await expect(status).toBeDisabled();
    releaseNote();await expect(status).toBeEnabled();await expect(confirm).not.toBeChecked();
    const unsaved='QA unsaved note retained through preview refresh';await page.getByPlaceholder('Ghi chú nội bộ...').fill(unsaved);
    const external=await request.put(`${api}${path}/status`,{headers,data:{status:'in_progress',expected_version:noteVersion}});expect(external.ok()).toBeTruthy();
    await panel.getByText('Tìm hồ sơ khác',{exact:true}).click();await panel.getByLabel('Tên hoặc thông tin liên hệ',{exact:true}).fill(name);await panel.getByRole('button',{name:'Tìm hồ sơ',exact:true}).click();await panel.getByRole('button',{name:new RegExp(profiles[0].phone)}).click();
    await expect(panel.getByRole('button',{name:'Tải lại yêu cầu để đối chiếu',exact:true})).toBeVisible();await expect(resolve).toBeDisabled();
    await panel.getByRole('button',{name:'Tải lại yêu cầu để đối chiếu',exact:true}).click();await expect(status).toHaveValue('in_progress');await expect(page.getByPlaceholder('Ghi chú nội bộ...')).toHaveValue(unsaved);
    await expect(confirm).not.toBeChecked();await confirm.check();await expect(resolve).toBeEnabled();
    await page.route(`**${path}`,async route=>{const response=await route.fetch();parentCaptured=true;await parentGate;await route.fulfill({response});});
    await resolve.click();await expect.poll(()=>parentCaptured).toBe(true);await expect(status).toBeDisabled();await expect(page.getByRole('button',{name:'Gửi ghi chú',exact:true})).toBeDisabled();
    await page.getByPlaceholder('Ghi chú nội bộ...').fill('QA draft edited while matching refreshes');releaseParent();await expect(status).toBeEnabled();
    await expect(page.getByPlaceholder('Ghi chú nội bộ...')).toHaveValue('QA draft edited while matching refreshes');
    const detail=(await(await request.get(`${api}${path}`,{headers})).json()).data;expect(detail.contact.customer_id).toBe(profiles[0].id);expect(detail.contact.status).toBe('in_progress');expect(detail.internal_notes.filter((row:{note_text:string})=>row.note_text==='QA committed note')).toHaveLength(1);
  }finally{releaseNote();releaseParent();}
});

test('an interaction waits for parent refresh; older retries cannot unlock writes after a newer refresh failure',async({page,request})=>{
  test.setTimeout(120_000);
  const auth=await getQaAuth(request,api),headers={Authorization:`Bearer ${auth.access_token}`},group=(await(await request.get(`${api}/public/product-groups?page_size=1`)).json()).data.items[0];
  const created=await postPublicQaFixture(request,'/public/quote-requests',{full_name:`QA refresh barrier ${randomUUID()}`,phone:'0901234567',email:`barrier-${randomUUID()}@qa.invalid`,items:[{product_group_id:group.id,quantity:1}]});expect(created.status()).toBe(201);
  const id=(await created.json()).data.quote_request.id,path=`/song-thanh/quotes/${id}`;
  await authenticate(page,auth);await page.goto(`/admin/quotes/${id}`);await prepareInteraction(page,'QA interaction committed before parent read');
  const draft='QA unsaved note survives failed and out-of-order reads';await page.getByPlaceholder('Ghi chú nội bộ...').fill(draft);
  const releases:Array<()=>void>=[],captured=new Set<number>();let reads=0;
  const gates=Array.from({length:3},()=>new Promise<void>(resolve=>{releases.push(resolve);}));
  await page.route(`**${path}`,async route=>{
    const number=++reads,response=await route.fetch();captured.add(number);
    if(number<=3)await gates[number-1];
    if(number===1||number===4)await route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({ok:false,error:{code:'QA_READ_FAILURE',message:'QA delayed refresh failure'}})});
    else await route.fulfill({response});
  });
  const status=page.getByRole('combobox',{name:'Trạng thái',exact:true}),retry=page.getByRole('button',{name:'Tải lại yêu cầu',exact:true});
  try{
    await page.getByRole('button',{name:'Lưu tương tác',exact:true}).click();await expect.poll(()=>captured.has(1)).toBe(true);await expect(status).toBeDisabled();await expect(page.getByRole('button',{name:'Gửi ghi chú',exact:true})).toBeDisabled();
    releases[0]();await expect(retry).toBeVisible();await expect(retry).toBeEnabled();await expect(status).toBeDisabled();
    await retry.click();await expect.poll(()=>captured.has(2)).toBe(true);await retry.click();await expect.poll(()=>captured.has(3)).toBe(true);
    const first=page.waitForResponse(r=>r.url().endsWith(path));releases[1]();await first;await expect(status).toBeDisabled();
    const external=await request.post(`${api}${path}/internal-notes`,{headers,data:{note_text:'QA external committed note',request_key:randomUUID()}});expect(external.ok()).toBeTruthy();const version=(await external.json()).data.quote.version;
    const failed=page.waitForResponse(r=>r.url().endsWith(path)&&r.status()===503);await retry.click();await failed;
    const older=page.waitForResponse(r=>r.url().endsWith(path)&&r.status()===200);releases[2]();await older;await expect(status).toBeDisabled();await expect(retry).toBeVisible();await expect(page.getByPlaceholder('Ghi chú nội bộ...')).toHaveValue(draft);
    await retry.click();await expect(status).toBeEnabled();
    const submitted=page.waitForRequest(r=>r.method()==='PUT'&&r.url().endsWith(`${path}/status`)),saved=page.waitForResponse(r=>r.request().method()==='PUT'&&r.url().endsWith(`${path}/status`));await status.selectOption('in_progress');expect((await submitted).postDataJSON()).toEqual({status:'in_progress',expected_version:version});expect((await saved).ok()).toBeTruthy();await expect(status).toHaveValue('in_progress');
    const detail=(await(await request.get(`${api}${path}`,{headers})).json()).data;expect(detail.quote.status).toBe('in_progress');await expect(page.getByPlaceholder('Ghi chú nội bộ...')).toHaveValue(draft);
    const timeline=(await(await request.get(`${api}/song-thanh/request-work/quote/${id}/timeline`,{headers})).json()).data;expect(timeline.interactions.filter((row:{summary:string})=>row.summary==='QA interaction committed before parent read')).toHaveLength(1);
  }finally{releases.forEach(release=>release());}
});

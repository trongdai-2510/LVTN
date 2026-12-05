import {test,expect} from '@playwright/test';
import {randomUUID} from 'node:crypto';
import {getQaAuth} from './qaAuth';
import {postPublicQaFixture} from './publicQa';
const api=process.env.API_BASE_URL!;
test('B2-11 ambiguous identity stays unlinked until explicit human confirmation; retry preserves profiles and an unsaved note',async({page,request})=>{
  const auth=await getQaAuth(request,api),headers={Authorization:`Bearer ${auth.access_token}`},token=randomUUID(),name=`QA matching customer ${token}`;
  const profiles:Array<{id:string;email:string;phone:string}>=[];
  for(const [suffix,phone] of [['a','0901111111'],['b','0902222222']]){
    const email=`${suffix}-${token}@qa.invalid`,created=await request.post(`${api}/song-thanh/customers`,{headers,data:{full_name:name,phone,email}});expect(created.status()).toBe(201);profiles.push({id:(await created.json()).data.customer.id,email,phone});
  }
  const submitted=await postPublicQaFixture(request,'/public/contact-requests',{full_name:name,phone:profiles[0].phone,email:profiles[1].email,message:'QA deliberately contradictory identity'});expect(submitted.status()).toBe(201);const id=(await submitted.json()).data.contact_request.id;
  const before=(await (await request.get(`${api}/song-thanh/contacts/${id}`,{headers})).json()).data.contact;expect(before.customer_id).toBeNull();
  await page.addInitScript(value=>sessionStorage.setItem('song-thanh-admin-auth',JSON.stringify({accessToken:value.access_token,refreshToken:value.refresh_token,user:value.user,roles:value.roles,permissions:value.permissions})),auth);
  await page.goto(`/admin/contacts/${id}`);const panel=page.getByRole('region',{name:'Đối chiếu hồ sơ khách',exact:true});
  await expect(panel).toContainText('Số điện thoại và email khớp nhiều hồ sơ.');
  const note='QA unsaved note must survive confirmed identity link';await page.getByPlaceholder('Ghi chú nội bộ...',{exact:true}).fill(note);
  await expect(panel.getByRole('button',{name:'Xác nhận liên kết hồ sơ',exact:true})).toBeDisabled();
  await panel.getByRole('radio',{name:new RegExp(profiles[0].phone)}).check();
  await panel.getByLabel('Tôi đã kiểm tra và xác nhận đây là hồ sơ cần liên kết với yêu cầu này.',{exact:true}).check();
  const sent=page.waitForRequest(req=>req.method()==='POST'&&req.url().endsWith(`/request-work/contact/${id}/customer-match/resolve`));
  await panel.getByRole('button',{name:'Xác nhận liên kết hồ sơ',exact:true}).click();const payload=(await sent).postDataJSON();
  await expect.poll(async()=>(await (await request.get(`${api}/song-thanh/contacts/${id}`,{headers})).json()).data.contact.customer_id).toBe(profiles[0].id);
  await expect(page.getByPlaceholder('Ghi chú nội bộ...',{exact:true})).toHaveValue(note);
  const retry=await request.post(`${api}/song-thanh/request-work/contact/${id}/customer-match/resolve`,{headers,data:payload});expect(retry.ok()).toBeTruthy();expect((await retry.json()).data.replayed).toBe(true);
  const history=(await (await request.get(`${api}/song-thanh/request-work/contact/${id}/timeline`,{headers})).json()).data;expect(history.items.filter((event:{type:string})=>event.type==='customer_link_confirmed')).toHaveLength(1);
  for(const profile of profiles){const current=(await (await request.get(`${api}/song-thanh/customers/${profile.id}`,{headers})).json()).data.customer;expect(current.phone).toBe(profile.phone);expect(current.email).toBe(profile.email);}
});

import {test,expect} from '@playwright/test';
import {randomUUID} from 'node:crypto';
import {createRequire} from 'node:module';
import {resolve} from 'node:path';
import {getQaAuth,loginQaActor} from './qaAuth';
const api=process.env.API_BASE_URL!,requireApi=createRequire(resolve('../api/package.json'));

test('Dashboard priority uses current responsibility, opens the selected work view and clears revoked or unavailable data without AI',async({page,request})=>{
  test.setTimeout(180000);expect(process.env.DATABASE_NAME).toMatch(/_qa_nia_\d{13}$/);expect(process.env.AI_PROVIDER).toBe('openai');expect(process.env.AI_LIVE_REQUESTS_ENABLED).toBe('true');
  const db=requireApi('knex')({client:'pg',connection:{host:process.env.DATABASE_HOST,port:Number(process.env.DATABASE_PORT||5432),database:process.env.DATABASE_NAME,user:process.env.DATABASE_USER,password:process.env.DATABASE_PASSWORD}}),admin=await getQaAuth(request,api),headers={Authorization:`Bearer ${admin.access_token}`},token=randomUUID(),mine=randomUUID(),blocked=randomUUID(),quote=randomUUID(),other=randomUUID();let actorId:string|undefined;
  const post=async(path:string,data:unknown)=>{const response=await request.post(`${api}/song-thanh/${path}`,{headers,data});expect(response.ok(),await response.text()).toBeTruthy();return(await response.json()).data;};
  try{
    const role=(await post('admin-roles',{name:`QA priority role ${token}`})).role;
    const contactCodes=['contact.read','contact.update_status','contact.assign'];
    const grant=async(codes:string[])=>{const response=await request.put(`${api}/song-thanh/admin-roles/${role.id}/permissions`,{headers,data:{permission_codes:codes}});expect(response.ok(),await response.text()).toBeTruthy();};await grant(contactCodes);
    const email=`qa-priority-${token}@qa.invalid`,password=`Fixture!${randomUUID()}`;await post('admin-users',{display_name:'QA priority coordinator',email,temporary_password:password,role_ids:[role.id]});
    const actor=await db('admin_user').where({email}).first('id','logic_user_id');actorId=actor.id;
    await db.transaction(async(trx:ReturnType<typeof db>)=>{
      await trx('admin_user').insert({id:other,email:`${other}@qa.invalid`,display_name:'QA unavailable assignee',password_hash:'not-a-login',status:'locked'});await trx('admin_user_role').insert({admin_user_id:other,admin_role_id:role.id});const owner=await trx('admin_user').where({id:other}).first('logic_user_id');
      const oldest=(await trx('contact_request').select(trx.raw("coalesce(min(created_at),clock_timestamp())-interval '1 day' as instant")).first()).instant;
      await trx('contact_request').insert([{id:mine,full_name:`QA my priority ${token}`,phone:'0901234567',message:'QA',status:'new',assigned_to:actor.logic_user_id},{id:blocked,full_name:`QA blocked priority ${token}`,phone:'0901234567',message:'QA',status:'new',assigned_to:owner.logic_user_id,created_at:oldest}]);
      await trx('quote_request').insert({id:quote,full_name:`PRIVATE quote priority ${token}`,phone:'0901234567',status:'new',assigned_to:actor.logic_user_id});
    });
    const signed=await loginQaActor(request,api,email,password);expect(signed.ok()).toBeTruthy();const auth=(await signed.json()).data,actorHeaders={Authorization:`Bearer ${auth.access_token}`};
    const read=async()=>{const response=await request.get(`${api}/song-thanh/operations/overview`,{headers:actorHeaders});expect(response.ok(),await response.text()).toBeTruthy();return(await response.json()).data;};
    const initial=await read();expect(initial.capabilities).toEqual(['contact']);expect(initial.counts.mine).toBe(1);expect(initial.counts.blocked).toBe(0);expect(JSON.stringify(initial)).not.toContain(blocked);
    const managerOverview = await request.get(api+'/song-thanh/operations/overview',{headers});
    expect((await managerOverview.json()).data.counts.blocked).toBeGreaterThan(0);
    expect(JSON.stringify(initial)).not.toContain(`PRIVATE quote priority ${token}`);expect((await request.get(`${api}/song-thanh/operations/overview`)).status()).toBe(401);expect((await request.get(`${api}/song-thanh/operations/overview?owner=${other}`,{headers:actorHeaders})).status()).toBe(400);
    const errors:string[]=[];page.on('pageerror',error=>errors.push(error.message));let aiCalls=0;page.on('request',req=>{if(/\/nia\/.+messages|\/ai-analysis|api\.openai\.com/.test(req.url()))aiCalls++;});
    await page.addInitScript(value=>sessionStorage.setItem('song-thanh-admin-auth',JSON.stringify({accessToken:value.access_token,refreshToken:value.refresh_token,user:value.user,roles:value.roles,permissions:value.permissions})),auth);await page.goto('/admin/dashboard');
    const panel=page.getByRole('region',{name:'Việc cần ưu tiên',exact:true}),nav=panel.getByRole('navigation',{name:'Góc nhìn công việc từ Dashboard'});await expect(nav.getByRole('link',{name:'Việc của tôi: 1',exact:true})).toBeVisible();await expect(panel.getByRole('link',{name:`QA blocked priority ${token}`,exact:true})).toHaveCount(0);
    await expect(panel.getByRole('link',{name:`QA my priority ${token}`,exact:true})).toHaveAttribute('href',`/admin/contacts/${mine}?work_source=contact&work_id=${mine}`);
    for(const width of [320,375,390,768,1024,1440]){await page.setViewportSize({width,height:1200});expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);await panel.evaluate(element=>window.scrollTo({top:Math.max(0,element.getBoundingClientRect().top+window.scrollY-100),behavior:'instant'}));await panel.screenshot({path:resolve(`../tmp/nia-qa/dashboard-priority-${width}.png`)});}
    const manager=await page.context().browser()!.newPage();
    await manager.addInitScript(value=>sessionStorage.setItem('song-thanh-admin-auth',JSON.stringify({accessToken:value.access_token,refreshToken:value.refresh_token,user:value.user,roles:value.roles,permissions:value.permissions})),admin);
    await manager.goto('/admin/dashboard');
    await manager.getByRole('link',{name:/^Cần chú ý:/}).click();await expect(manager).toHaveURL(/\/admin\/work\?view=blocked$/);await expect(manager.getByRole('tab',{name:'Cần chú ý',exact:true})).toHaveAttribute('aria-selected','true');await manager.getByRole('textbox',{name:'Tìm tên công việc'}).fill(`QA blocked priority ${token}`);await manager.getByRole('button',{name:'Tìm kiếm',exact:true}).click();await expect(manager.getByRole('link',{name:/^(Chọn người phụ trách|Xem và phản hồi)$/,exact:true})).toHaveAttribute('href',`/admin/contacts/${blocked}?work_source=contact&work_id=${blocked}`);
    await manager.reload();await expect(manager.getByRole('tab',{name:'Cần chú ý',exact:true})).toHaveAttribute('aria-selected','true');await manager.close();await page.goto('/admin/dashboard');await expect(nav.getByRole('link',{name:'Việc của tôi: 1',exact:true})).toBeVisible();
    let outage=true;await page.route('**/operations/overview',async route=>{if(outage){outage=false;await route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({ok:false,error:{code:'QA_OVERVIEW_UNAVAILABLE',message:'QA overview temporarily unavailable'}})});}else await route.continue();});await panel.getByRole('button',{name:'Làm mới việc ưu tiên',exact:true}).click();await expect(panel.getByRole('alert')).toBeVisible();await expect(nav).toHaveCount(0);await panel.getByRole('button',{name:'Làm mới việc ưu tiên',exact:true}).click();await expect(nav.getByRole('link',{name:'Việc của tôi: 1',exact:true})).toBeVisible();
    await grant([...contactCodes,'quote.read','quote.update_status']);await page.evaluate(()=>window.dispatchEvent(new Event('focus')));await expect(nav.getByRole('link',{name:'Việc của tôi: 2',exact:true})).toBeVisible();expect((await read()).capabilities).toEqual(['contact','quote']);
    await grant(['quote.read','quote.update_status']);await page.evaluate(()=>window.dispatchEvent(new Event('focus')));await expect(nav.getByRole('link',{name:'Việc của tôi: 1',exact:true})).toBeVisible();await expect(panel.getByRole('link',{name:`QA blocked priority ${token}`,exact:true})).toHaveCount(0);const scoped=await read();expect(scoped.capabilities).toEqual(['quote']);expect(JSON.stringify(scoped)).not.toContain(blocked);
    await grant([]);await page.evaluate(()=>window.dispatchEvent(new Event('focus')));await expect(panel).toHaveCount(0);expect(aiCalls).toBe(0);expect(errors).toEqual([]);
  }finally{
    await db('contact_request').whereIn('id',[mine,blocked]).update({deleted_at:db.fn.now()});await db('quote_request').where({id:quote}).update({deleted_at:db.fn.now()});await db('admin_user').whereIn('id',[other,...(actorId?[actorId]:[])]).update({status:'locked'});await db.destroy();
  }
});

import {test,expect} from '@playwright/test';
import {randomUUID} from 'node:crypto';
import {createRequire} from 'node:module';
import {resolve} from 'node:path';
import {getQaAuth} from './qaAuth';

const api=process.env.API_BASE_URL!;
const requireApi=createRequire(resolve('../api/package.json'));

test('B2 customer history beyond 100 requests opens complete scoped pagination, including archives, without mixing another customer or quote lines',async({page,request})=>{
  expect(process.env.DATABASE_NAME).toMatch(/_qa_nia_\d{13}$/);
  expect(process.env.AI_PROVIDER).toBe('openai');expect(process.env.AI_LIVE_REQUESTS_ENABLED).toBe('true');
  const db=requireApi('knex')({client:'pg',connection:{host:process.env.DATABASE_HOST,port:Number(process.env.DATABASE_PORT||5432),database:process.env.DATABASE_NAME,user:process.env.DATABASE_USER,password:process.env.DATABASE_PASSWORD}});
  const customerId=randomUUID(),otherId=randomUUID(),name=`QA source paging ${randomUUID()}`;
  const auth=await getQaAuth(request,api),headers={Authorization:`Bearer ${auth.access_token}`};
  try{
    await db.transaction(async(trx:ReturnType<typeof db>)=>{
      await trx('customer_profile').insert([{id:customerId,full_name:name},{id:otherId,full_name:`${name} unrelated`}]);
      const group=await trx('product_group').first('id');
      for(const source of ['contact','quote']){
        const rows=Array.from({length:102},(_,index)=>({id:randomUUID(),customer_id:customerId,full_name:`${name} ${source} ${index}`,phone:'0901234567',message:'Local QA fixture',status:'new',deleted_at:index===101?new Date():null,created_at:new Date(Date.now()-index*1000)}));
        await trx(`${source}_request`).insert([...rows,{...rows[0],id:randomUUID(),customer_id:otherId,full_name:`${name} unrelated`}]);
        if(source==='quote')await trx('quote_item').insert([1,2].map(quantity=>({quote_request_id:rows[0].id,product_group_id:group.id,quantity,quantity_raw:String(quantity),quantity_state:'confirmed'})));
      }
    });
    const detailResponse=await request.get(`${api}/song-thanh/customers/${customerId}`,{headers});expect(detailResponse.ok()).toBeTruthy();
    const detail=(await detailResponse.json()).data;
    expect(detail.contacts).toHaveLength(100);expect(detail.quotes).toHaveLength(100);
    expect(Number(detail.summary.contact_count)).toBe(102);expect(Number(detail.summary.quote_count)).toBe(102);
    await page.addInitScript(value=>sessionStorage.setItem('song-thanh-admin-auth',JSON.stringify({accessToken:value.access_token,refreshToken:value.refresh_token,user:value.user,roles:value.roles,permissions:value.permissions})),auth);
    for(const [source,label,linkLabel] of [['contacts','Liên hệ','Xem toàn bộ liên hệ'],['quotes','Báo giá','Xem toàn bộ báo giá']]){
      await page.goto(`/admin/customers/${customerId}`);
      await expect(page.getByRole('button',{name:`${label} 102`,exact:true})).toBeVisible();
      await page.getByRole('button',{name:`${label} 102`,exact:true}).click();
      await expect(page.getByText('Đang hiển thị 100 trong tổng số 102 yêu cầu.',{exact:true})).toBeVisible();
      await page.getByRole('link',{name:linkLabel,exact:true}).click();
      await expect(page).toHaveURL(new RegExp(`/admin/${source}\\?customer_id=${customerId}&deleted_scope=all`));
      await expect(page.getByText('Hiển thị 1 - 20 của 102 kết quả',{exact:true})).toBeVisible();
      await expect(page.getByRole('link').filter({hasText:`${name} unrelated`})).toHaveCount(0);
      for(let index=0;index<5;index++){
        await page.locator('[data-pagination-pages="true"]').getByRole('button',{name:'Sau',exact:true}).click();
        await expect(page.getByText(`Hiển thị ${(index+1)*20+1} - ${Math.min((index+2)*20,102)} của 102 kết quả`,{exact:true})).toBeVisible();
      }
      await page.getByRole('combobox',{name:'Phạm vi dữ liệu',exact:true}).selectOption('deleted');
      await expect(page.getByText('Hiển thị 1 - 1 của 1 kết quả',{exact:true})).toBeVisible();
      await page.setViewportSize({width:320,height:780});
      expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
      await page.screenshot({path:resolve(`../tmp/nia-qa/customer-${source}-mobile.png`),fullPage:true});
      await page.setViewportSize({width:1280,height:720});
      expect((await request.get(`${api}/song-thanh/${source}?customer_id=invalid`,{headers})).status()).toBe(400);
    }
  }finally{
    for(const source of ['contact','quote'])await db(`${source}_request`).whereIn('customer_id',[customerId,otherId]).delete();
    await db('customer_profile').whereIn('id',[customerId,otherId]).delete();
    await db.destroy();
  }
});

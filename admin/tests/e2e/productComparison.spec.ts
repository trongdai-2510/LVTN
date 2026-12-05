import {test,expect,type APIRequestContext} from '@playwright/test';
import {randomUUID} from 'node:crypto';
import {resolve} from 'node:path';
import {getQaAuth} from './qaAuth';
const api=process.env.API_BASE_URL!,publicSite=process.env.FRONTEND_BASE_URL!;
async function fixture(request:APIRequestContext){
  const admin=await getQaAuth(request,api),headers={Authorization:`Bearer ${admin.access_token}`};
  const catalog=await request.get(`${api}/public/product-groups?page_size=1`);expect(catalog.ok()).toBeTruthy();const source=(await catalog.json()).data.items[0];
  const detail=(await (await request.get(`${api}/public/product-groups/${source.slug}`)).json()).data.product_group;expect(detail.thumbnail_file_id).toBeTruthy();
  const token=randomUUID(),name=`QA compare-${token}`,slug=`qa-compare-${token}`;
  const created=await request.post(`${api}/song-thanh/product-groups`,{headers,data:{name,slug,category_id:detail.category_id,brand_id:detail.brand_id,thumbnail_file_id:detail.thumbnail_file_id}});expect(created.status()).toBe(201);const group=(await created.json()).data.product_group;
  const variants:Array<{id:string;model_code:string;internal:string}>=[];
  for(let i=0;i<4;i++){
    const model=`Mfr-${i}-${token}-${'AbC0123456789'.repeat(3)}`,internal=`PRIVATE-SKU-${randomUUID()}`;
    const response=await request.post(`${api}/song-thanh/product-variants`,{headers,data:{product_group_id:group.id,model_code:model,sku:internal,variant_name:`QA comparison model ${i}`,public_price_mode:'contact_for_quote'}});expect(response.status()).toBe(201);const variant=(await response.json()).data.product_variant;variants.push({id:variant.id,model_code:model,internal});
    expect((await request.post(`${api}/song-thanh/product-variants/${variant.id}/attributes`,{headers,data:{attribute_name:'Công suất',attribute_value:'100 W'}})).status()).toBe(201);
    if(i===0)expect((await request.post(`${api}/song-thanh/product-variants/${variant.id}/attributes`,{headers,data:{attribute_name:'IP',attribute_value:'IP65'}})).status()).toBe(201);
  }
  const current=(await (await request.get(`${api}/song-thanh/product-groups/${group.id}`,{headers})).json()).data.product_group;
  const published=await request.put(`${api}/song-thanh/product-groups/${group.id}`,{headers,data:{review_status:'approved',publish_status:'published',expected_updated_at:current.updated_at}});expect(published.ok()).toBeTruthy();
  for(const variant of variants){const row=(await (await request.get(`${api}/song-thanh/product-variants/${variant.id}`,{headers})).json()).data.product_variant;const response=await request.put(`${api}/song-thanh/product-variants/${variant.id}`,{headers,data:{review_status:'approved',publish_status:'published',expected_updated_at:row.updated_at}});expect(response.ok()).toBeTruthy();}
  return{headers,group:{...group,name,slug},variants};
}
test('C01/C08/C18-C20 real catalog picker, union blank cells, exact model quote and independent restored state',async({page,request})=>{
  const f=await fixture(request),[a,b]=f.variants;
  await page.goto(`${publicSite}/san-pham/${f.group.slug}?variant=${a.id}`);
  await page.getByRole('button',{name:`So sánh ${a.model_code}`,exact:true}).click();
  await expect(page.getByText('So sánh 1/3',{exact:true})).toBeVisible();
  await page.goto(`${publicSite}/san-pham/danh-sach?q=${encodeURIComponent(f.group.name)}`);
  await page.getByRole('button',{name:`So sánh ${f.group.name}`,exact:true}).click();
  const picker=page.getByRole('dialog',{name:'Chọn model để so sánh',exact:true});await expect(picker).toBeVisible();
  expect(JSON.parse(await page.evaluate(()=>sessionStorage.getItem('song-thanh:compare-items'))??'[]')).toHaveLength(1);
  await picker.getByLabel('Tìm mã hoặc tên model',{exact:true}).fill(b.model_code);
  await picker.getByText(b.model_code,{exact:true}).click();await expect(picker).toHaveCount(0);
  await page.getByRole('link',{name:'So sánh ngay',exact:true}).click();
  await expect(page.getByRole('heading',{name:'So sánh theo model',exact:true})).toBeVisible();
  const table=page.getByRole('table'),ip=table.getByRole('row').filter({has:page.getByRole('rowheader',{name:'Cấp bảo vệ IP',exact:true})});
  await expect(ip.getByRole('cell').nth(0)).toContainText('IP65');await expect(ip.getByRole('cell').nth(1)).toHaveText('');
  await expect(page.getByLabel('Chỉ xem khác biệt',{exact:true})).not.toBeChecked();
  await page.getByLabel('Chỉ xem khác biệt',{exact:true}).check();await expect(ip).toBeVisible();await expect(table.getByRole('rowheader',{name:'Công suất tác dụng',exact:true})).toHaveCount(0);
  await page.getByLabel('Chỉ xem khác biệt',{exact:true}).uncheck();
  const before=await page.evaluate(()=>sessionStorage.getItem('song-thanh:compare-items'));
  await table.getByRole('button',{name:'Yêu cầu báo giá',exact:true}).nth(1).click();
  const quote=page.getByRole('dialog',{name:'Danh sách yêu cầu',exact:true});await expect(quote).toBeVisible();await expect(quote).toContainText(b.model_code);
  expect(await page.evaluate(()=>sessionStorage.getItem('song-thanh:compare-items'))).toBe(before);
  const quoteItems=JSON.parse(await page.evaluate(()=>sessionStorage.getItem('song-thanh:quote-request-items'))??'[]');expect(quoteItems).toHaveLength(1);expect(quoteItems[0].product_group_id).toBe(f.group.id);expect(quoteItems[0].product_variant_id).toBe(b.id);
  await page.getByRole('button',{name:'Đóng danh sách yêu cầu',exact:true}).click();await page.reload();
  await expect(page.getByRole('table').getByText(a.model_code,{exact:true})).toBeVisible();await expect(page.getByRole('table').getByText(b.model_code,{exact:true})).toBeVisible();
  await page.setViewportSize({width:320,height:780});expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  const region=page.getByRole('region',{name:'Bảng so sánh thông số',exact:true});expect(await region.evaluate(element=>element.scrollWidth>element.clientWidth)).toBe(true);
  for(const variant of f.variants)await expect(page.getByRole('main')).not.toContainText(variant.internal);
  await page.screenshot({path:resolve('../tmp/nia-qa/comparison-mobile.png'),fullPage:true});
  await page.goto(`${publicSite}/san-pham/danh-sach?q=${encodeURIComponent(f.group.name)}`);const opener=page.getByRole('button',{name:`So sánh ${f.group.name}`,exact:true});await opener.click();await expect(page.getByRole('dialog',{name:'Chọn model để so sánh',exact:true})).toBeVisible();await page.keyboard.press('Escape');await expect(opener).toBeFocused();
});
test('C11/C20 fourth selections are refused; unpublished models are removed without substitution or loss of quote items',async({page,request})=>{
  const f=await fixture(request),[a,b,c,d]=f.variants;
  await page.addInitScript(items=>{if(!sessionStorage.getItem('qa-compare-initialized')){sessionStorage.setItem('song-thanh:compare-items',JSON.stringify(items));sessionStorage.setItem('qa-compare-initialized','1');}},[a,b,c].map(row=>({scope:'variant',id:row.id})));
  await page.goto(`${publicSite}/san-pham/${f.group.slug}?variant=${d.id}`);await page.getByRole('button',{name:`So sánh ${d.model_code}`,exact:true}).click();
  await expect(page.getByText('Danh sách đã đủ ba lựa chọn. Xóa một lựa chọn để thêm model khác.',{exact:true}).last()).toBeVisible();
  expect(JSON.parse(await page.evaluate(()=>sessionStorage.getItem('song-thanh:compare-items'))??'[]').map((row:{id:string})=>row.id)).toEqual([a.id,b.id,c.id]);
  const current=(await (await request.get(`${api}/song-thanh/product-variants/${b.id}`,{headers:f.headers})).json()).data.product_variant;
  expect((await request.put(`${api}/song-thanh/product-variants/${b.id}`,{headers:f.headers,data:{publish_status:'unpublished',expected_updated_at:current.updated_at}})).ok()).toBeTruthy();
  await page.goto(`${publicSite}/san-pham/so-sanh`);await page.reload();
  await expect(page.getByRole('table').getByText(a.model_code,{exact:true})).toBeVisible();await expect(page.getByRole('table').getByText(b.model_code,{exact:true})).toHaveCount(0);await expect(page.getByRole('table').getByText(c.model_code,{exact:true})).toBeVisible();
  expect(JSON.parse(await page.evaluate(()=>sessionStorage.getItem('song-thanh:compare-items'))??'[]').map((row:{id:string})=>row.id)).toEqual([a.id,c.id]);
});
test('C17 compare request failure keeps selections for a real retry and never fabricates result rows',async({page,request})=>{
  const f=await fixture(request),refs=f.variants.slice(0,2).map(row=>({scope:'variant',id:row.id}));
  await page.addInitScript(items=>sessionStorage.setItem('song-thanh:compare-items',JSON.stringify(items)),refs);
  await page.route('**/public/product-comparison/resolve',route=>route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({ok:false,error:{code:'QA_UNAVAILABLE',message:'Explicit transport failure fixture',details:null}})}));
  await page.goto(`${publicSite}/san-pham/so-sanh`);await expect(page.getByRole('alert',{name:'Không tải được so sánh',exact:true})).toBeVisible();await expect(page.getByRole('table')).toHaveCount(0);
  expect(JSON.parse(await page.evaluate(()=>sessionStorage.getItem('song-thanh:compare-items'))??'[]')).toEqual(refs);
  await page.unroute('**/public/product-comparison/resolve');await page.getByRole('button',{name:'Thử tải lại',exact:true}).click();await expect(page.getByRole('table')).toBeVisible();
});

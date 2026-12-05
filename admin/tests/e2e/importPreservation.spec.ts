import {test,expect} from '@playwright/test';
import ExcelJS from 'exceljs';
import {randomUUID} from 'node:crypto';
import {getQaAuth} from './qaAuth';

const api=process.env.API_BASE_URL!;
test('B5-02/06/14 reimporting a real workbook keeps empty prices, manufacturer identity and the existing internal key',async({page,request})=>{
  const auth=await getQaAuth(request,api),headers={Authorization:`Bearer ${auth.access_token}`},key=randomUUID();
  const get=async(path:string)=>{const response=await request.get(`${api}/song-thanh/${path}`,{headers});expect(response.ok()).toBeTruthy();return(await response.json()).data;};
  const post=async(path:string,data:unknown)=>{const response=await request.post(`${api}/song-thanh/${path}`,{headers,data});expect(response.ok()).toBeTruthy();return(await response.json()).data;};
  const source=(await(await request.get(`${api}/public/product-groups?page_size=1`)).json()).data.items[0],original=(await(await request.get(`${api}/public/product-groups/${source.slug}`)).json()).data.product_group;
  const category=(await get(`product-categories/${original.category_id}`)).category,parent=(await get(`product-categories/${category.parent_id}`)).category;
  const name=`QA import preserve ${key}`,model=`00Ab-C-${key}-Full-Manufacturer-Model`,internal=`PRIVATE-KEEP-${key}`;
  const mapping={category_main_column:'Danh mục chính',category_sub_column:'Danh mục con',product_group_column:'Nhóm sản phẩm',product_variant_column:'Tên biến thể',model_code_column:'Mã model',short_description_column:'Mô tả ngắn',public_price_column:'Giá công khai',spec_columns:[],attribute_columns:['Power Factor'],ignored_columns:[]};
  async function workbook(empty:boolean){const book=new ExcelJS.Workbook(),sheet=book.addWorksheet('Sản phẩm');sheet.addRow(['Danh mục chính','Danh mục con','Nhóm sản phẩm','Tên biến thể','Mã model','Mô tả ngắn','Giá công khai','Power Factor']);sheet.addRow([parent.name,category.name,name,`QA ${key}`,model,empty?'':'Keep database description',empty?'':'123456',empty?'':'0.95']);return Buffer.from(await book.xlsx.writeBuffer());}
  // Set up a real approved/unpublished record through the original import API.
  const uploadedFirst=await request.post(`${api}/song-thanh/import-batches/upload`,{headers,multipart:{file:{name:`qa-first-${key}.xlsx`,mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',buffer:await workbook(false)}}});expect(uploadedFirst.ok()).toBeTruthy();const first=(await uploadedFirst.json()).data.batch.id;
  await post(`import-batches/${first}/confirm-mapping`,mapping);await post(`import-batches/${first}/pending-product-groups/bulk-approve`,{});await post(`import-batches/${first}/pending-variants/bulk-approve`,{target_status:'ready_to_apply'});await post(`import-batches/${first}/apply`,{});
  const staged=(await get(`import-batches/${first}/pending-variants?status=all&page_size=20`)).items[0],variantId=staged.mapped_official_id;
  const before=(await get(`product-variants/${variantId}`)).product_variant,groupId=before.product_group_id;expect(before.model_code).toBe(model);expect(Number(before.public_price_amount)).toBe(123456);
  const changed=await request.put(`${api}/song-thanh/product-variants/${variantId}`,{headers,data:{sku:internal,expected_updated_at:before.updated_at}});expect(changed.ok()).toBeTruthy();
  await page.addInitScript(value=>sessionStorage.setItem('song-thanh-admin-auth',JSON.stringify({accessToken:value.access_token,refreshToken:value.refresh_token,user:value.user,permissions:value.permissions,roles:value.roles})),auth);
  await page.goto('/admin/import/new');await page.locator('[data-import-upload-file="true"]').setInputFiles({name:`qa-empty-${key}.xlsx`,mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',buffer:await workbook(true)});
  const uploaded=page.waitForResponse(response=>response.request().method()==='POST'&&response.url().endsWith('/import-batches/upload'));await page.locator('[data-import-upload-submit="true"]').click();expect((await uploaded).ok()).toBeTruthy();
  // Upload navigates the document, so Chrome may discard its response body.
  // Read the actual destination selected by the application instead.
  await expect(page).toHaveURL(/\/admin\/import\/[0-9a-f-]{36}$/);const second=new URL(page.url()).pathname.split('/').at(-1)!;
  await expect(page.locator('[data-import-column-mapping="true"]')).toBeVisible();
  await page.getByRole('combobox',{name:'Cách xử lý cột Power Factor',exact:true}).selectOption({label:'Thuộc tính biến thể'});
  const mapped=page.waitForResponse(response=>response.request().method()==='POST'&&response.url().endsWith(`/import-batches/${second}/confirm-mapping`));await page.locator('[data-import-mapping-submit="true"]').click();const mappedResponse=await mapped;expect(mappedResponse.ok()).toBeTruthy();expect(mappedResponse.request().postDataJSON().public_price_column).toBe('Giá công khai');expect(mappedResponse.request().postDataJSON().model_code_column).toBe('Mã model');
  const secondStaged=(await get(`import-batches/${second}/pending-variants?page_size=20`)).items[0];expect(secondStaged.mapped_official_id).toBe(variantId);expect(secondStaged.model_code).toBe(model);expect(secondStaged.sku).not.toBe(internal);await expect(page.getByRole('main')).not.toContainText(internal);
  const groupReview=page.waitForResponse(response=>response.request().method()==='POST'&&response.url().endsWith(`/import-batches/${second}/review-transition`));await page.locator('[data-import-review-panel="groups"]').getByRole('button',{name:'Duyệt',exact:true}).click();expect((await groupReview).ok()).toBeTruthy();
  await page.getByRole('tab',{name:/^Biến thể tạm/}).click();
  const variantReview=page.waitForResponse(response=>response.request().method()==='POST'&&response.url().endsWith(`/import-batches/${second}/review-transition`));await page.locator('[data-import-review-panel="variants"]').getByRole('button',{name:'Duyệt',exact:true}).click();expect((await variantReview).ok()).toBeTruthy();
  const ready=page.waitForResponse(response=>response.request().method()==='POST'&&response.url().endsWith(`/import-batches/${second}/review-transition`));await page.getByRole('button',{name:'Đặt sẵn sàng áp dụng',exact:true}).first().click();expect((await ready).ok()).toBeTruthy();
  const fieldReview=page.getByRole('group',{name:'Đối chiếu từng trường Excel'}).or(page.locator('[data-import-field-review="true"]'));
  await expect(page.locator('[data-import-apply-button="true"]')).toBeDisabled();
  await fieldReview.getByRole('button',{name:'Tạo bản đối chiếu',exact:true}).click();
  await fieldReview.locator('summary').filter({hasText:'trường giữ nguyên trên trang này'}).click();
  await expect(fieldReview.getByText('Nguồn để trống',{exact:true}).first()).toBeVisible();
  await fieldReview.getByRole('button',{name:'Duyệt giữ nguyên dữ liệu hiện có',exact:true}).click();
  await expect(fieldReview.getByText('Đã duyệt lựa chọn',{exact:true})).toBeVisible();
  page.once('dialog',dialog=>dialog.accept());const applying=page.waitForResponse(response=>response.request().method()==='POST'&&response.url().endsWith(`/import-batches/${second}/apply`));await page.locator('[data-import-apply-button="true"]').click();const applied=await applying;expect(applied.ok()).toBeTruthy();expect((await applied.json()).data.result).toMatchObject({created_product_groups:0,created_variants:0,updated_product_groups:0,updated_variants:0,selected_fields:0});
  const saved=(await get(`product-variants/${variantId}`)).product_variant;expect(saved.sku).toBe(internal);expect(saved.model_code).toBe(model);expect(saved.public_price_mode).toBe('public_price');expect(Number(saved.public_price_amount)).toBe(123456);expect((await get(`product-groups/${groupId}`)).product_group.short_description).toBe('Keep database description');
  expect((await get(`product-variants/${variantId}/attributes`)).items.find((row:{attribute_name:string})=>row.attribute_name==='Power Factor').attribute_value).toBe('0.95');
  expect((await request.post(`${api}/song-thanh/import-batches/${second}/apply`,{headers,data:{}})).status()).toBe(409);expect((await get(`product-variants?q=${encodeURIComponent(model)}&page_size=20`)).items.filter((row:{model_code:string})=>row.model_code===model)).toHaveLength(1);
  for(const width of [320,390,1440]){await page.setViewportSize({width,height:1000});expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);}
});

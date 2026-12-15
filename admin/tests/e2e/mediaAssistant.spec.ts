import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { getQaAuth } from './qaAuth';
import {randomUUID} from 'node:crypto';
import {createRequire} from 'node:module';
import {resolve} from 'node:path';
const api = (process.env.API_BASE_URL || process.env.NEXT_PUBLIC_API_BASE_URL || 'http://localhost:4000').replace(/\/$/, '');
async function seed(page: Page, request: APIRequestContext) {
  const auth = await getQaAuth(request, api);
  await page.addInitScript((value) => sessionStorage.setItem('song-thanh-admin-auth', JSON.stringify({ accessToken: value.access_token, refreshToken: value.refresh_token, user: value.user, permissions: value.permissions, roles: value.roles })), auth);
  return auth;
}

test('native file review saves one image through its real product revision and advances only after success',async({page,request})=>{
  test.setTimeout(180000);expect(process.env.DATABASE_NAME).toMatch(/_qa_nia_\d{13}$/);
  const auth=await seed(page,request),headers={Authorization:`Bearer ${auth.access_token}`};
  const catalog=await request.get(`${api}/song-thanh/product-groups?page_size=1&publish_status=published&deleted_scope=active`,{headers});expect(catalog.ok()).toBeTruthy();const product=(await catalog.json()).data.items[0];expect(product).toBeTruthy();
  const search=await request.get(`${api}/song-thanh/product-groups?${new URLSearchParams({q:product.name,page:'1',page_size:'10',deleted_scope:'active'})}`,{headers});expect(search.ok()).toBeTruthy();const target=(await search.json()).data.items.find((row:{name:string})=>row.name===product.name);expect(target).toBeTruthy();
  const sharp=createRequire(resolve('../api/package.json'))('sharp') as typeof import('sharp').default;
  const token=randomUUID(),names=[`qa-review-front-${token}.png`,`qa-review-back-${token}.png`];
  const images=await Promise.all(names.map(async(name,index)=>({name,mimeType:'image/png',buffer:await sharp({create:{width:24,height:24,channels:3,background:{r:50+index*90,g:110,b:160}}}).png().toBuffer()})));
  const ai:string[]=[],errors:string[]=[];page.on('pageerror',error=>errors.push(error.message));page.on('request',incoming=>{if(incoming.method()==='POST'&&/\/messages$|analysis-jobs/.test(incoming.url()))ai.push(incoming.url());});
  await page.goto('/admin/media');const created=page.waitForResponse(response=>response.request().method()==='POST'&&response.url().endsWith('/media-batches'));await page.getByLabel('Chọn ảnh hoặc PDF',{exact:true}).setInputFiles(images);const response=await created;expect(response.ok()).toBeTruthy();const batch=(await response.json()).data.batch;
  const review=page.getByRole('region',{name:'Kiểm tra từng tệp',exact:true});await expect(review.getByRole('heading',{name:new RegExp(`^qa-review-front-${token}\\.`)})).toBeVisible();
  await review.getByLabel('Chọn sản phẩm nhận tệp',{exact:true}).fill(product.name);await review.getByRole('button',{name:`Chọn ${product.name}`,exact:true}).first().click();await review.getByRole('button',{name:'Lưu ảnh vào sản phẩm',exact:true}).click();
  await expect(review.getByRole('heading',{name:new RegExp(`^qa-review-back-${token}\\.`)})).toBeVisible({timeout:40000});
  const current=await request.get(`${api}/song-thanh/media-batches/${batch.id}`,{headers});expect(current.ok()).toBeTruthy();const detail=(await current.json()).data;
  const saved=detail.items.find((row:{source_path:string})=>row.source_path===names[0]),untouched=detail.items.find((row:{source_path:string})=>row.source_path===names[1]);
  expect(saved.status).toBe('applied');expect(saved.applied_result[0]).toMatchObject({product_group_id:target.id,kind:'image',review_status:'published'});expect(untouched.status).toBe('unmatched');
  await review.getByRole('button',{name:'Bỏ qua tệp',exact:true}).click();await expect.poll(async()=>{const result=await request.get(`${api}/song-thanh/media-batches/${batch.id}`,{headers});return(await result.json()).data.batch.status;}).toBe('applied');
  expect(ai).toEqual([]);expect(errors).toEqual([]);
});
// Songbot-specific chat/animation assertions are replaced by the real NIA
// conversation, proposal and PostgreSQL scenarios in nia.spec.ts and nia.test.ts.
for (const width of [1440, 320]) {
  test(`media workspace keeps ordinary upload independent from NIA at ${width}px`, async ({ page, request }, testInfo) => {
    await seed(page, request);
    await page.setViewportSize({ width, height: 900 });
    const errors: string[] = [];
    const analysis: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('request', (incoming) => { if (incoming.method() === 'POST' && /analysis-jobs|analyze-local|assistant\/ask/.test(incoming.url())) analysis.push(incoming.url()); });
    await page.goto('/admin/media');
    await expect(page.getByRole('heading', { name: 'Ảnh & tài liệu' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Kéo ảnh hoặc PDF vào đây' })).toBeVisible();
    await expect(page.getByLabel('Chọn ảnh hoặc PDF', { exact: true })).toBeAttached();
    await expect(page.getByRole('button', { name: 'Chọn tệp' })).toBeVisible();
    await page.getByRole('button', { name: 'Hỏi NIA', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'NIA hỗ trợ nhanh' });
    await dialog.getByRole('button', { name: 'Trao đổi', exact: true }).click();
    await expect(dialog.getByLabel('Nội dung cần hỗ trợ')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
    await page.screenshot({ path: testInfo.outputPath(`nia-media-${width}.png`), fullPage: true });
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    expect(analysis).toEqual([]);
    expect(errors).toEqual([]);
  });
}

test('media failed upload is rejected by the real backend and creates no empty work session', async ({ page, request }) => {
  const auth = await seed(page, request);
  const headers = { Authorization: `Bearer ${auth.access_token}` };
  const before = await request.get(`${api}/song-thanh/media-batches`, { headers });
  expect(before.ok()).toBeTruthy();
  const ids = new Set(((await before.json()).data.items as { id: string }[]).map((item) => item.id));
  await page.goto('/admin/media');
  const rejected = page.waitForResponse((response) => response.request().method() === 'POST' && response.url() === `${api}/song-thanh/files/upload`);
  await page.getByLabel('Chọn ảnh hoặc PDF', { exact: true }).setInputFiles({ name: 'qa-nia-broken.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('invalid image fixture') });
  expect((await rejected).status()).toBe(400);
  await expect(page.getByRole('alert').filter({ hasText: /Không thêm được file nào/ })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Kéo ảnh hoặc PDF vào đây' })).toBeVisible();
  const after = await request.get(`${api}/song-thanh/media-batches`, { headers });
  const current = (await after.json()).data.items as { id: string }[];
  expect(current.filter((item) => !ids.has(item.id))).toEqual([]);
});

test('media keeps the import link in its upload context without exposing an ID input', async ({ page, request }) => {
  await seed(page, request);
  await page.goto('/admin/media?import_batch_id=00000000-0000-4000-8000-000000000999');
  await expect(page.getByRole('link', { name: 'lô Excel đã mở', exact: true })).toBeVisible();
  await expect(page.getByLabel('Mã lô Excel đã nhập')).toHaveCount(0);
  await expect(page.getByLabel('Chọn ảnh hoặc PDF', { exact: true })).toBeAttached();
});

test('retired media chat and local-model HTTP endpoints are absent', async ({ request }) => {
  const auth = await getQaAuth(request, api);
  const headers = { Authorization: `Bearer ${auth.access_token}` };
  expect((await request.get(`${api}/song-thanh/media-batches/local-ai/status`, { headers })).status()).toBe(404);
  expect((await request.post(`${api}/song-thanh/media-batches/assistant/ask`, { headers, data: { question: 'QA retired route' } })).status()).toBe(404);
  const status = await request.get(`${api}/song-thanh/media-batches/ai/status`, { headers });
  expect(status.ok()).toBeTruthy();
  expect((await status.json()).data).toMatchObject({ provider: 'openai', locality: 'external_api' });
});

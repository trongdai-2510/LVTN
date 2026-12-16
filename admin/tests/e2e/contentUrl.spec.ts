import {expect,test,type Page} from '@playwright/test';

async function mockContent(page:Page){
  const auth={accessToken:'content-url-fixture',refreshToken:'content-url-fixture',user:{id:'url-editor',display_name:'Người biên tập',email:'editor@qa.invalid',status:'active'},roles:['super_admin'],permissions:['page_content.read','page_content.create','page_content.update','file.read']};
  const writes:Array<Record<string,unknown>>=[];
  await page.addInitScript(session=>sessionStorage.setItem('song-thanh-admin-auth',JSON.stringify(session)),auth);
  await page.route('**/*',async route=>{
    const request=route.request(),url=new URL(request.url()),path=url.pathname.replace(/^\/api/,'');
    if(url.origin==='http://localhost:3001'&&!url.pathname.startsWith('/api/'))return route.continue();
    const json=(data:unknown)=>route.fulfill({json:{ok:true,data}});
    if(path==='/auth/me')return json(auth);
    if(path==='/public/site-shell')return json({});
    if(path==='/song-thanh/page-contents/81000000-0000-4000-8000-000000000077')return json({page_content:{id:'81000000-0000-4000-8000-000000000077',title:'So sánh sản phẩm',slug:'so-sanh-san-pham',content_type:'page',content_html:'<p>Nội dung trang.</p>',review_status:'draft',publish_status:'unpublished',extra_blocks:{blocks:[]},updated_at:'2026-12-16T00:00:00Z'}});
    if(path==='/song-thanh/page-contents'){
      if(request.method()==='POST'){const body=request.postDataJSON();writes.push(body);return json({page_content:{...body,id:'81000000-0000-4000-8000-000000000088',created_at:'2026-12-16T00:00:00Z',updated_at:'2026-12-16T00:00:00Z'}});}
      const rows=url.searchParams.get('q')==='da-co'? [{id:'81000000-0000-4000-8000-000000000099',title:'Trang đã có',slug:'da-co'}]:[];
      return json({items:rows,pagination:{page:1,page_size:100,total:rows.length}});
    }
    if(request.method()!=='GET')throw Error(`Unexpected write ${path}`);
    return json({items:[],unread_count:0});
  });
  return writes;
}

test('the page URL follows normal typing, accepts a full pasted address and saves only the page slug',async({page},testInfo)=>{
  const writes=await mockContent(page);await page.goto('/admin/page-contents/new?template=generic');
  const title=page.getByRole('textbox',{name:'Tiêu đề trang',exact:true}),slug=page.getByRole('textbox',{name:'Đường dẫn trên website',exact:true});
  await title.pressSequentially('Chinh sach doi tra',{delay:10});await expect(slug).toHaveValue('chinh-sach-doi-tra');
  await slug.fill('duong-dan-rieng');await title.fill('Tên trang đã thay đổi');await expect(slug).toHaveValue('duong-dan-rieng');
  await page.getByRole('button',{name:'Dùng tên trang',exact:true}).click();await title.fill('Chính sách đổi trả');await expect(slug).toHaveValue('chinh-sach-doi-tra');
  await slug.fill('https://songthanh.vn/trang-moi/?utm_source=test#noi-dung');await slug.press('Tab');await expect(slug).toHaveValue('trang-moi');await expect(page.getByLabel('Địa chỉ trang',{exact:true})).toHaveText('http://localhost:3000/trang-moi');
  await page.getByRole('textbox',{name:'Nội dung trang',exact:true}).fill('Đây là nội dung bản nháp để kiểm tra tạo trang mới.');
  await page.setViewportSize({width:390,height:844});expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);await page.screenshot({path:testInfo.outputPath('page-url-mobile.png'),fullPage:true});
  await page.getByRole('button',{name:'Tạo nội dung',exact:true}).click();await expect.poll(()=>writes.length).toBe(1);expect(writes[0].slug).toBe('trang-moi');expect(writes[0].publish_status).toBe('unpublished');
});

test('duplicate and malformed addresses are explained beside the field without showing escaped URLs',async({page})=>{
  await mockContent(page);await page.goto('/admin/page-contents/new?template=generic');const slug=page.getByRole('textbox',{name:'Đường dẫn trên website',exact:true});
  await slug.fill('da-co');await expect(page.getByText('Đường dẫn đã được dùng. Chọn đường dẫn khác hoặc mở trang hiện có.',{exact:true})).toBeVisible();await expect(page.getByRole('link',{name:'Mở trang “Trang đã có”',exact:true})).toHaveAttribute('href','/admin/page-contents/81000000-0000-4000-8000-000000000099');
  await slug.fill('https://songthanh.vn/thu-muc/trang');await slug.press('Tab');await expect(page.getByText('Trang phụ có dạng /ten-trang, không thêm thư mục con.',{exact:true})).toBeVisible();await expect(page.getByLabel('Địa chỉ trang',{exact:true})).toHaveCount(0);await expect(page.getByRole('button',{name:'Xem trước',exact:true})).toBeDisabled();
});

test('system pages keep their actual fixed website address, including nested routes',async({page})=>{
 await mockContent(page);await page.goto('/admin/page-contents/81000000-0000-4000-8000-000000000077');
 const slug=page.getByRole('textbox',{name:'Đường dẫn trên website',exact:true});await expect(slug).toHaveValue('/san-pham/so-sanh');await expect(slug).toHaveAttribute('readonly','');await expect(page.getByLabel('Địa chỉ trang',{exact:true})).toHaveText('http://localhost:3000/san-pham/so-sanh');
});

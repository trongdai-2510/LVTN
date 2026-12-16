const {WEBSITE_PAGES}=require('./websitePages.cjs');
const pageTitleSlug=value=>String(value??'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/[đĐ]/g,'d').toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'');

function pageContentUrl(value,contentType='page'){
  let path=String(value??'').trim();
  const invalid=message=>({slug:'',path:'',error:message,reserved:false});
  if(!path)return {slug:'',path:'',error:null,reserved:false};
  if(/^https?:\/\//i.test(path)){
    try{path=new URL(path).pathname;}catch{return invalid('Đường link chưa hợp lệ.');}
  }else if(path.startsWith('//')||/^[a-z][a-z0-9+.-]*:/i.test(path))return invalid('Nhập đường dẫn của trang, không dùng liên kết thực thi hoặc địa chỉ đặc biệt.');
  path=path.split(/[?#]/)[0].replace(/^\/+|\/+$/g,'');
  try{path=decodeURIComponent(path);}catch{return invalid('Đường dẫn có ký tự mã hóa chưa hợp lệ.');}
  if(contentType==='news'&&path.startsWith('tin-tuc/'))path=path.slice(8);
  if(path.includes('/')||path.includes('\\'))return invalid(contentType==='news'?'Đường dẫn bài viết có dạng /tin-tuc/ten-bai-viet.':'Trang phụ có dạng /ten-trang, không thêm thư mục con.');
  if(/[^\p{L}\p{N}\s_-]/u.test(path))return invalid('Đường dẫn chỉ dùng chữ, số và dấu gạch nối.');
  const slug=pageTitleSlug(path);
  if(!slug||slug.length>255)return invalid('Đường dẫn cần từ 1 đến 255 ký tự.');
  if(['admin','api','auth','admin-preview','next'].includes(slug))return invalid('Đường dẫn này dành cho hệ thống. Chọn tên khác cho trang.');
  const publicPath=contentType==='news'?`/tin-tuc/${slug}`:`/${slug}`;
  return {slug,path:publicPath,error:null,reserved:contentType!=='news'&&WEBSITE_PAGES.some(page=>page.path===publicPath||page.contentSlug===slug)};
}
module.exports={pageContentUrl,pageTitleSlug};

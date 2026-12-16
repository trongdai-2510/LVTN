/** Public routes and their managed content keys. Dynamic detail pages come from the database. */
const WEBSITE_PAGES = [
  { path: '/', title: 'Trang chủ', banner: true },
  { path: '/san-pham', title: 'Sản phẩm', banner: true, contentSlug: 'san-pham' },
  { path: '/san-pham/danh-sach', title: 'Danh sách sản phẩm', banner: true, contentSlug: 'danh-sach-san-pham', editorial: 'listing', template: 'product-listing' },
  { path: '/san-pham/so-sanh', title: 'So sánh sản phẩm', banner: true, contentSlug: 'so-sanh-san-pham', tool: 'compare' },
  { path: '/san-pham/ho-tro-lua-chon', title: 'Hỗ trợ lựa chọn thiết bị', banner: true, contentSlug: 'ho-tro-lua-chon', tool: 'selection' },
  { path: '/gioi-thieu', title: 'Giới thiệu công ty', banner: true, contentSlug: 'gioi-thieu' },
  { path: '/ho-so-nang-luc', title: 'Hồ sơ năng lực', banner: true, contentSlug: 'ho-so-nang-luc' },
  { path: '/dich-vu', title: 'Dịch vụ', banner: true, contentSlug: 'dich-vu' },
  { path: '/du-an', title: 'Dự án', banner: true, contentSlug: 'du-an' },
  { path: '/tin-tuc', title: 'Tin tức', banner: true, contentSlug: 'tin-tuc' },
  { path: '/doi-tac-thuong-hieu', title: 'Thương hiệu và đối tác', banner: true, contentSlug: 'doi-tac-thuong-hieu' },
  { path: '/phan-hoi-bao-gia', title: 'Phản hồi báo giá', banner: false },
  { path: '/danh-gia-ho-tro', title: 'Đánh giá hỗ trợ', banner: false },
  { path: '/lien-he', title: 'Liên hệ', banner: true, contentSlug: 'lien-he' },
  { path: '/chinh-sach-van-chuyen', title: 'Chính sách vận chuyển', banner: true, contentSlug: 'chinh-sach-van-chuyen' },
  { path: '/tim-kiem', title: 'Tìm kiếm', banner: false, contentSlug: 'tim-kiem', editorial: 'search', template: 'search' }
];

const WEBSITE_MANAGEMENT_SOURCES = {
  followup: { label: 'Chăm sóc khách hàng', href: '/work', permission: 'contact.read', detail: 'Tạo liên kết đánh giá từ hồ sơ liên hệ hoặc báo giá đã xử lý.' },
  content: { label: 'Nội dung trang và SEO', href: '/page-contents', permission: 'page_content.read', detail: 'Tiêu đề, lời giới thiệu, hướng dẫn và khối nội dung bổ sung.' },
  document: { label: 'PDF và ảnh hồ sơ năng lực', href: '/page-contents', permission: 'page_content.read', detail: 'Thay PDF, chọn thêm/bỏ ảnh từng trang và sắp xếp thứ tự tài liệu.' },
  home: { label: 'Bố cục và nội dung trang chủ', href: '/home-page', permission: 'home_page.read', detail: 'Các phần hiển thị, thứ tự, sản phẩm và banner được chọn.' },
  banners: { label: 'Banner trên trang', href: '/banners', permission: 'banner.read', detail: 'Ảnh, nội dung và nút dẫn tới trang khác.' },
  products: { label: 'Sản phẩm', href: '/product-groups', permission: 'product_group.read', detail: 'Tên, nội dung, ảnh, tài liệu, cấu hình công khai và SEO sản phẩm.' },
  variants: { label: 'Model và thông số', href: '/product-variants', permission: 'product_variant.read', detail: 'Cấu hình, thuộc tính và dữ liệu kỹ thuật của từng model.' },
  categories: { label: 'Danh mục sản phẩm', href: '/product-categories', permission: 'product_category.read', detail: 'Tên, phân cấp, thứ tự danh mục và cấu hình hỗ trợ lựa chọn.' },
  selection: { label: 'Câu hỏi và quy tắc lựa chọn', href: '/product-categories', permission: 'selection_profile.read', detail: 'Mở danh mục tương ứng để cấu hình và công bố bộ câu hỏi.' },
  brands: { label: 'Thông tin thương hiệu', href: '/brands', permission: 'brand.read', detail: 'Tên, logo và trạng thái thương hiệu.' },
  brandPages: { label: 'Hồ sơ thương hiệu', href: '/page-contents/brand-pages', permission: 'page_content.read', detail: 'Nội dung chi tiết, nguồn, tài liệu và SEO của trang thương hiệu.' },
  partners: { label: 'Đối tác', href: '/partners', permission: 'partner.read', detail: 'Danh sách, logo và thông tin đối tác.' },
  certificates: { label: 'Chứng nhận', href: '/certificates', permission: 'certificate.read', detail: 'Chứng nhận và ảnh công bố của công ty.' },
  services: { label: 'Dịch vụ', href: '/services', permission: 'service.read', detail: 'Nội dung, ảnh, SEO và sản phẩm liên quan của từng dịch vụ.' },
  projects: { label: 'Dự án', href: '/projects', permission: 'project.read', detail: 'Hồ sơ, ảnh và sản phẩm liên quan của dự án.' },
  news: { label: 'Bài viết và danh mục tin', href: '/page-contents?view=library&kind=news&lane=all', permission: 'page_content.read', detail: 'Các bài viết, chuyên mục và trạng thái công bố.' },
  tags: { label: 'Nhãn sản phẩm', href: '/tags', permission: 'tag.read', detail: 'Tên, biểu tượng, màu nhãn; gán nhãn tại sản phẩm để cập nhật danh sách.' },
  settings: { label: 'Thông tin công ty và liên hệ', href: '/website-settings', permission: 'website_settings.read', detail: 'Hotline, email, địa chỉ, giờ làm việc, bản đồ và các thiết lập chung.' },
  menu: { label: 'Liên kết dẫn tới trang', href: '/menu', permission: 'menu.read', detail: 'Menu đầu trang và chân trang được quản lý riêng với nội dung trang.' }
};

const sourcesByPath = {
  '/phan-hoi-bao-gia': ['followup'],
  '/danh-gia-ho-tro': ['followup'],
  '/': ['home', 'banners', 'products', 'categories', 'brands', 'settings', 'menu'],
  '/san-pham': ['content', 'banners', 'categories', 'products', 'brands', 'menu'],
  '/san-pham/danh-sach': ['content', 'banners', 'products', 'categories', 'brands', 'tags', 'menu'],
  '/san-pham/so-sanh': ['content', 'banners', 'products', 'variants', 'menu'],
  '/san-pham/ho-tro-lua-chon': ['content', 'banners', 'selection', 'categories', 'variants', 'menu'],
  '/gioi-thieu': ['content', 'banners', 'certificates', 'brands', 'partners', 'settings', 'menu'],
  '/ho-so-nang-luc': ['content', 'document', 'banners', 'menu'],
  '/dich-vu': ['content', 'banners', 'services', 'menu'],
  '/du-an': ['content', 'banners', 'projects', 'menu'],
  '/tin-tuc': ['content', 'banners', 'news', 'menu'],
  '/doi-tac-thuong-hieu': ['content', 'banners', 'brands', 'partners', 'menu'],
  '/lien-he': ['content', 'banners', 'settings', 'menu'],
  '/chinh-sach-van-chuyen': ['content', 'banners', 'settings', 'menu'],
  '/tim-kiem': ['content', 'products', 'brands', 'menu']
};
for (const page of WEBSITE_PAGES) page.sources = sourcesByPath[page.path];

const WEBSITE_PAGE_FAMILIES = [
  { type: 'page', pattern: '/[slug]', title: 'Trang nội dung', permission: 'page_content.read', sources: ['content', 'banners', 'menu'], description: 'Trang được tạo từ hồ sơ nội dung đã công bố; bố cục theo mẫu của website.' },
  { type: 'product', pattern: '/san-pham/[slug]', title: 'Chi tiết sản phẩm', permission: 'product_group.read', sources: ['products', 'variants', 'banners', 'menu'], description: 'Trang tự cập nhật từ nhóm sản phẩm và model. Bố cục chọn cấu hình là chức năng của website.' },
  { type: 'brand', pattern: '/doi-tac-thuong-hieu/[slug]', title: 'Chi tiết thương hiệu', permission: 'brand.read', sources: ['brands', 'brandPages', 'products', 'banners', 'menu'], description: 'Thông tin thương hiệu, hồ sơ thương hiệu và sản phẩm là các nguồn riêng.' },
  { type: 'service', pattern: '/dich-vu/[slug]', title: 'Chi tiết dịch vụ', permission: 'service.read', sources: ['services', 'banners', 'menu'], description: 'Trang tự cập nhật từ hồ sơ dịch vụ, nội dung và sản phẩm liên quan.' },
  { type: 'project', pattern: '/du-an/[slug]', title: 'Chi tiết dự án', permission: 'project.read', sources: ['projects', 'banners', 'menu'], description: 'Trang tự cập nhật từ hồ sơ, ảnh và sản phẩm liên quan của dự án.' },
  { type: 'news', pattern: '/tin-tuc/[slug]', title: 'Bài viết', permission: 'page_content.read', sources: ['news', 'banners', 'menu'], description: 'Trang tự cập nhật từ bài viết và chuyên mục đã công bố.' },
  { type: 'tag', pattern: '/san-pham/nhan/[slug]', title: 'Sản phẩm theo nhãn', permission: 'tag.read', sources: ['tags', 'products', 'menu'], description: 'Tên, biểu tượng và màu lấy từ nhãn. Danh sách tự cập nhật khi gán nhãn cho sản phẩm công khai; cách phân trang là chức năng cố định.' },
  { type: 'category', pattern: '/san-pham/danh-sach?categories=[slug]', title: 'Danh mục sản phẩm', permission: 'product_category.read', sources: ['categories', 'products', 'selection', 'menu'], description: 'Một ngữ cảnh của trang danh sách; lấy tên, phân cấp và sản phẩm từ danh mục.' }
];

function websitePagePath(slug) {
  if (slug === 'home' || slug === 'trang-chu') return '/';
  return WEBSITE_PAGES.find(page => 'contentSlug' in page && page.contentSlug === slug)?.path ?? `/${encodeURIComponent(slug)}`;
}

const WEBSITE_CATALOG_TYPES = ['page', 'product', 'brand', 'service', 'project', 'news', 'category', 'tag'];

exports.WEBSITE_PAGES = WEBSITE_PAGES;
exports.websitePagePath = websitePagePath;
exports.WEBSITE_CATALOG_TYPES = WEBSITE_CATALOG_TYPES;
exports.WEBSITE_MANAGEMENT_SOURCES = WEBSITE_MANAGEMENT_SOURCES;
exports.WEBSITE_PAGE_FAMILIES = WEBSITE_PAGE_FAMILIES;

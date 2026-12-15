# Đối chiếu trang website với phạm vi quản trị

Ngày rà soát ban đầu: 14/12/2026. Bảng bên dưới lưu lại thiếu sót tại thời điểm rà soát. **Cập nhật triển khai 15/12/2026:** đã bổ sung bản đồ quản trị theo trang, nguồn/nơi sửa theo quyền, hồ sơ biên tập Danh sách sản phẩm và Tìm kiếm, công cụ gán PDF/ảnh hồ sơ năng lực và bộ chọn đích đọc dữ liệu hiện hành. Xem [hướng dẫn và giới hạn hiện tại](website-page-management.md). Các nhận xét “chưa có” bên dưới mô tả bản cũ.

## Kết luận

Website có 20 mẫu route công khai (không tính hai route xem trước của admin). Màn Trang hệ thống hiện liệt kê 10 mẫu nội dung biên tập. Hai tập này có mục đích khác nhau, nhưng admin chưa có một màn đối chiếu đầy đủ giúp người vận hành biết trang công khai được tạo từ những nguồn nào và phần nào chưa thể sửa.

Danh sách chung `shared/websitePages.cjs` hiện có đường dẫn, tên, khả năng nhận banner và một số khóa nội dung. Nó chưa mô tả đầy đủ khu vực quản trị, quyền cần có, từng phần nội dung hoặc giới hạn quản lý của mỗi trang. Kiểm thử route hiện chỉ phát hiện thiếu đăng ký, chưa xác nhận trang đã có đủ công cụ quản trị.

## Bản đồ 20 mẫu route

| Trang / mẫu đường dẫn | Nơi quản trị hiện có | Giới hạn hoặc phần cần làm rõ |
| --- | --- | --- |
| Trang chủ `/` | Trang chủ `/home-page`, Banner, Cấu hình website, các phân hệ cung cấp nội dung | Nằm ngoài danh sách Trang hệ thống; cần chỉ dẫn từ bản đồ website tới cấu hình và các nguồn dữ liệu. |
| Giới thiệu `/gioi-thieu` | Trang nội dung, Banner, Cấu hình website, Chứng nhận, Thương hiệu, Đối tác | Một trang dùng nhiều nguồn; cần nhận diện từng khối và nơi sửa. |
| Hồ sơ năng lực `/ho-so-nang-luc` | Trang nội dung, Banner | PDF chính và ảnh các trang tài liệu đang khai báo trực tiếp trong code; Kho tệp chưa thay thế được các tài liệu này qua cấu hình trang. |
| Sản phẩm `/san-pham` | Trang nội dung, Banner, Danh mục, Nhóm sản phẩm | Cần phân biệt lời dẫn của trang với dữ liệu danh mục/sản phẩm và thứ tự các khối. |
| Danh sách sản phẩm `/san-pham/danh-sach` | Nhóm sản phẩm, Danh mục, Thương hiệu, Banner | Tiêu đề/ngữ cảnh được dựng từ danh mục, bộ lọc và code; không có hồ sơ biên tập trang tương đương trang Sản phẩm. Banner chỉ hiện trong ngữ cảnh danh sách không lọc theo cơ chế hiện có. |
| Chi tiết sản phẩm `/san-pham/[slug]` | Nhóm sản phẩm, Biến thể, Thông số, Ảnh/tài liệu, Banner | Cần dẫn tới đúng nhóm/model; việc có dữ liệu sản phẩm không đồng nghĩa mọi phần bố cục hay nhãn giao diện đều cấu hình được. |
| Sản phẩm theo nhãn `/san-pham/nhan/[slug]` | Nhãn và gán nhãn trong sản phẩm | Trang tự dựng từ nhãn và các sản phẩm công khai; tiêu đề, mô tả tổng hợp, SEO mẫu nằm trong code; chưa hỗ trợ banner ở route này. |
| So sánh `/san-pham/so-sanh` | Hồ sơ nội dung công cụ, Banner, dữ liệu model/thông số | Bản sửa mới quản lý phần biên tập, SEO và banner. Ẩn hồ sơ nội dung không tắt chức năng so sánh. |
| Hỗ trợ lựa chọn `/san-pham/ho-tro-lua-chon` | Hồ sơ nội dung công cụ, Banner, cấu hình lựa chọn ở Danh mục, dữ liệu đã xác minh của model | Cần chỉ rõ cả nơi sửa nội dung trang và nơi sửa câu hỏi/quy tắc/dữ liệu. Ẩn hồ sơ nội dung không tắt công cụ. |
| Tìm kiếm `/tim-kiem` | Dữ liệu sản phẩm và thương hiệu ở phân hệ tương ứng | Nội dung mở đầu và SEO trang tìm kiếm đang cố định trong code; chưa có khu vực quản trị riêng cho phần đó. |
| Danh sách dịch vụ `/dich-vu` | Trang nội dung, Dịch vụ, Banner | Trang gồm nội dung mở đầu và dữ liệu dịch vụ; cần chỉ dẫn cả hai nguồn. |
| Chi tiết dịch vụ `/dich-vu/[slug]` | Dịch vụ, Banner | Cần mở đúng dịch vụ từ trang đang xem; phần hiển thị phụ thuộc các trường của module dịch vụ. |
| Danh sách dự án `/du-an` | Trang nội dung, Dự án, Banner | Cần phân biệt nội dung trang danh sách với từng dự án. |
| Chi tiết dự án `/du-an/[slug]` | Dự án, ảnh dự án, Banner | Cần dẫn tới đúng hồ sơ dự án và nơi quản lý ảnh. |
| Thương hiệu và đối tác `/doi-tac-thuong-hieu` | Trang nội dung, Thương hiệu, Đối tác, Banner | Hai loại dữ liệu nằm ở hai module khác nhau; cần ghi rõ từng khối. |
| Chi tiết thương hiệu `/doi-tac-thuong-hieu/[slug]` | Thương hiệu, Hồ sơ thương hiệu, dữ liệu sản phẩm, Banner | Hồ sơ thương hiệu và thông tin thương hiệu là hai nguồn; cần dẫn đúng theo ID thương hiệu. |
| Danh sách tin `/tin-tuc` | Hồ sơ trang Tin tức, bài viết, danh mục tin, Banner | Cần nhận diện rõ trang tổng hợp, bài viết và danh mục tin. |
| Chi tiết tin `/tin-tuc/[slug]` | Bài viết trong Trang nội dung, danh mục tin, Banner | Cần dẫn tới đúng bài và trạng thái xuất bản của bài đó. |
| Liên hệ `/lien-he` | Trang nội dung, Cấu hình website, Banner; yêu cầu gửi tới Liên hệ | Thông tin liên hệ và nội dung trang sửa được; cấu trúc/logic form là phần chức năng trong code. |
| Trang nội dung tùy chỉnh `/[slug]` | Trang nội dung, Banner, Menu | Bản ghi mới tự có route khi công bố. Một số slug chính sách có giao diện chuyên biệt; cần ghi rõ dữ liệu nào dùng từ hồ sơ và phần nào do mẫu giao diện dựng. |

## Các thiếu sót cụ thể còn tồn tại

1. **Thiếu bản đồ quản trị theo trang:** Trang hệ thống chỉ là danh sách các hồ sơ biên tập đã định nghĩa, chưa phải danh sách tất cả trang website và nơi quản trị của chúng.
2. **Có nội dung thực tế chưa thay được trong admin:** ví dụ PDF/ảnh hồ sơ năng lực đang cố định. Việc có nút mở Kho tệp chưa đủ để gán tài liệu mới vào trang.
3. **Thiếu chỉ dẫn về nguồn và phạm vi:** một trang có thể dùng Page Content, Banner, sản phẩm hoặc cấu hình chung; người vận hành chưa được nhìn thấy quan hệ này một cách nhất quán.
4. **Đăng ký route chưa chứng minh đủ khả năng quản lý:** tên và URL xuất hiện trong bộ chọn chỉ xác nhận khả năng tìm thấy trang, chưa xác nhận tất cả nội dung cần vận hành đều có nơi sửa.

## Chuẩn hoàn thiện cần áp dụng

- Tại không gian quản lý website hiện có, cho người dùng tìm một trang/loại trang và thấy ngay: phần nào xuất hiện trên website, nguồn dữ liệu, nút mở đúng khu vực quản trị, quyền cần có và phần còn cố định.
- Với trang sinh từ dữ liệu, dẫn tới đúng bản ghi sản phẩm/bài viết/dịch vụ…; danh sách phải truy vấn DB và phân trang, không liệt kê thủ công từng bản ghi.
- Nội dung nghiệp vụ cần thay trong vận hành phải có trường cấu hình thực sự và được frontend sử dụng. Nếu một phần chưa cấu hình được, hiển thị rõ giới hạn thay vì trình bày như đã quản lý toàn bộ trang.
- Khi lập trình thêm một loại trang mới, phải khai báo nguồn/nơi quản trị và kiểm chứng đường đi sửa → lưu/công bố → hiển thị lại. Kiểm tra riêng khả năng tìm thấy route là chưa đủ.
- Logic chức năng và thành phần giao diện cố định được ghi nhận rõ; không mặc định biến mọi nhãn/nút hoặc toàn bộ bố cục thành một trình dựng website.

Nguồn xác minh chính: `frontend/src/app/**/page.tsx`, `admin/src/features/website-content/page-content-studio/SystemPagesOverview.tsx`, `pageContentTemplates.ts`, `shared/websitePages.cjs` và các component ghép nội dung tương ứng. Lượt này là rà soát phạm vi quản trị; chưa thay đổi giao diện hoặc dữ liệu vận hành.

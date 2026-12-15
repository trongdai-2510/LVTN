# Quản trị các trang website

Cập nhật ngày 15/12/2026.

## Người vận hành dùng ở đâu?

Vào **Nội dung website → Quản lý các trang** (`/admin/page-contents?view=map`). Chọn loại trang, tìm theo tên rồi mở một dòng để thấy nguồn nội dung và nút **Mở quản lý**. Một trang có thể dùng nhiều nguồn: nội dung biên tập, banner, sản phẩm, thông tin công ty, menu… Tài khoản thiếu quyền thấy hướng dẫn nhưng không có nút mở phân hệ bị hạn chế.

Bản đồ gồm 14 đường dẫn có sẵn và 8 nhóm trang sinh từ dữ liệu: trang nội dung, sản phẩm, thương hiệu, dịch vụ, dự án, bài viết, nhãn và danh mục. Chính sách vận chuyển là đường dẫn chuyên biệt của mẫu trang nội dung. Bản ghi mới, kể cả bản nháp, được truy vấn trực tiếp từ phân hệ gốc. Mở lại trang, quay lại cửa sổ hoặc bấm **Cập nhật danh sách** để đọc dữ liệu hiện hành; không khai báo từng bản ghi vào code.

Các liên kết dẫn tới đúng hồ sơ theo ID: nhóm sản phẩm, bài viết, dịch vụ, dự án, danh mục và hồ sơ thương hiệu. Nhãn dẫn tới thư viện đã lọc theo slug. Bản nháp có lời nhắc chỉnh sửa/xem trước tại phân hệ trước khi công bố.

## Nội dung biên tập và tài liệu

- **Trang hệ thống** có 12 mẫu biên tập, gồm So sánh sản phẩm, Hỗ trợ lựa chọn, Danh sách sản phẩm và Tìm kiếm. Có thể sửa tiêu đề, lời dẫn, nội dung, khối bổ sung và SEO phù hợp với mẫu.
- Danh sách sản phẩm dùng tiêu đề/lời dẫn biên tập khi không lọc. Khi lọc danh mục/thương hiệu, tiêu đề ngữ cảnh vẫn lấy từ dữ liệu đang chọn. Tìm kiếm giữ quy tắc không lập chỉ mục.
- Hồ sơ năng lực có thẻ **Tài liệu hồ sơ năng lực**: chọn/tải PDF và tối đa 60 ảnh trang từ Kho tệp, đổi thứ tự và công bố. Chưa cấu hình hoặc chọn dùng lại mặc định sẽ dùng bộ tài liệu có sẵn. Tham chiếu tệp theo vòng đời nội dung; tệp nháp không được mở quyền công khai. Xem tệp nháp qua chức năng xem tệp xác thực trong Admin; URL công khai chỉ hoạt động khi có nội dung công bố sử dụng tệp.
- Ẩn hồ sơ của hai trang công cụ áp dụng phần biên tập/SEO; chức năng vẫn tồn tại với lời dẫn mặc định. Banner có trạng thái riêng. Bản đồ giải thích phạm vi này.

## Banner và menu

**Trang đặt banner** cho duyệt/tìm theo tên, phân trang và thử lại khi lỗi mạng; chỉ cho chọn trang thực sự hỗ trợ banner. Không yêu cầu nhập URL cho các loại nội dung đang hỗ trợ.

Đích đến của banner/nút/menu nội bộ dùng cùng bộ chọn, thêm danh mục và nhãn sản phẩm. Nhãn phải hoạt động và có sản phẩm công khai theo đầy đủ quy tắc catalog. Liên kết bên ngoài/đặc biệt có chế độ riêng, kiểm tra URL an toàn.

Bộ chọn đọc lại mỗi khi mở, chỉ lấy nội dung công khai. Bản đồ quản trị dùng API xác thực riêng nên vẫn quản lý được bản nháp. Banner/menu vẫn lưu URL theo schema hiện có; đổi slug không tự viết lại các URL đã lưu. Cần cập nhật liên kết hoặc tạo redirect khi đổi URL đang dùng.

## Cơ chế và mở rộng

`GET /song-thanh/website-pages` là bản đồ xác thực, phân trang và kiểm tra quyền theo loại nội dung trước khi đọc bản nháp. `GET /public/website-pages` là danh sách đích công khai. Cả hai không lưu cache và đọc DB tại thời điểm yêu cầu.

`shared/websitePages.cjs` cùng `.d.cts` định nghĩa chung đường dẫn, khả năng nhận banner và nguồn/nơi quản trị. Khi lập trình thêm **chức năng hoặc loại trang hoàn toàn mới**, người phát triển phải khai báo nơi quản trị và kết nối dữ liệu thật. Kiểm thử `frontend/tests/websitePages.test.mjs` đối chiếu mọi mẫu route công khai, kể cả route động, và thất bại khi thiếu đăng ký. Với sản phẩm/bài viết/trang thuộc loại hiện có, bản ghi mới tự xuất hiện từ DB.

Bố cục chức năng, bộ lọc, phân trang và logic nghiệp vụ vẫn thuộc phần mềm; bản đồ nêu rõ phạm vi. Khi đóng gói API, giữ `shared` cạnh `api` theo cấu trúc repo; entrypoint vẫn là `dist/main.js`. Không cần migration/seed.

## Kiểm chứng

Unit test kiểm tra phủ route, nguồn quản trị, dữ liệu mới/đổi tên/xóa, quyền bản nháp, giới hạn truy vấn, URL chuẩn, tham chiếu PDF/ảnh và xuất bản. E2E fixture kiểm tra mở đúng nơi quản lý, bản nháp mới, lỗi mạng, phân trang, mở lại bộ chọn, focus, khả năng truy cập và màn hình 320 px.

Từ `admin`: `npx.cmd playwright test --config tests/website-pages.config.ts`; so sánh/gợi ý: `npx.cmd playwright test --config tests/public-tools.config.ts`. Smoke test DB chỉ đọc; không seed, migration hoặc công bố dữ liệu thật.

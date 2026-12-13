# Kiểm tra chọn thiết bị và so sánh với dữ liệu thật

Ngày kiểm tra: 11/12/2026. Frontend chạy bản production build riêng; API NestJS kết nối trực tiếp PostgreSQL `song_thanh_cms` trên máy. Các phản hồi catalog, hồ sơ lựa chọn, ảnh và bảng so sánh trong bộ kiểm tra thật đều lấy từ API, không thay bằng fixture.

## Chọn thiết bị

Đã kiểm tra tìm danh mục, chuyển bước, tìm theo tên sản phẩm, phân trang trên danh mục 687 model, tải ảnh thật, nhận diện từng cấu hình và chuyển model sang so sánh. Chế độ tra cứu đã bỏ hàng trạng thái đạt/không đạt, dòng “0 điều kiện” và lời giải thích đánh giá không áp dụng. Tên cấu hình riêng được hiển thị dưới mã model.

Phát hiện dữ liệu: cả `selection_category_config` và `selection_config_revision` đều có 0 dòng. Bốn mẫu danh mục thật đều trả `mode: basic`. Vì vậy hiện chỉ có thể xác nhận tra cứu catalog; chưa thể kiểm chứng lựa chọn theo điều kiện kỹ thuật với cấu hình thật. Cần cấu hình và công bố quy tắc đã được nghiệp vụ xác nhận để có hướng dẫn kỹ thuật.

## So sánh

Đã kiểm tra hai và ba model thật DLV2-9N, DLV2-9T, DLV2-9V; đối chiếu từng ô của 19 thông số với phản hồi API; lọc khác biệt, xem nguồn, thêm/thay/xóa model, giữ lựa chọn sau tải lại và tạo danh sách yêu cầu đúng ID model. Không gửi báo giá.

E2E kiểm tra vùng bấm tối thiểu 44 × 44 px, bấm thử nút thay model cuối, cuộn bằng bánh xe và vị trí tiêu đề bảng khi cuộn. Kiểm tra bằng Axe trên bảng so sánh không phát hiện lỗi WCAG A/AA trong phạm vi đã chạy.

Kiểm tra API bổ sung xác nhận model không tồn tại được trả trong `unavailable`, vẫn giữ model công khai hợp lệ; so sánh khác danh mục có cảnh báo; ID sai định dạng trả 400; tìm mã không tồn tại trả 0 kết quả.

## Lỗi đã tái hiện và sửa

- Khung chờ ban đầu quá thấp làm chân trang nhảy mạnh khi JavaScript và dữ liệu về: giữ chiều cao vùng công cụ theo màn hình, dùng cùng tiêu đề trong khung chờ.
- So sánh ba model trên màn hình 320 px có nút thay model chỉ rộng 31 px: bố trí lại nhóm nút và giữ kích thước bấm tối thiểu.
- Vùng trong suốt quanh nút liên hệ chặn nội dung: vùng trống cho phép thao tác xuyên qua. Nút và menu vẫn nhận thao tác trên các trang khác.
- Nút liên hệ nổi che nút thay model: ẩn nút nổi trong hai công cụ; báo giá vẫn có trong từng kết quả/cột so sánh. E2E xác nhận menu liên hệ ở trang chủ vẫn mở/đóng được.
- Tra cứu khi chưa có quy tắc vẫn hiện trạng thái đánh giá và lặp tên nhóm: bỏ đánh giá trong chế độ basic, hiển thị tên cấu hình riêng.

## Ma trận E2E thật

| Trình duyệt | Kích thước | Kết quả |
|---|---|---|
| Chrome | 1920 × 1080 | Qua toàn bộ hành trình |
| Chrome | 1366 × 768 | Qua toàn bộ hành trình |
| Firefox | 1366 × 768 | Qua toàn bộ hành trình |
| Chrome, giả lập cảm ứng | 820 × 1180 | Qua toàn bộ hành trình |
| Chrome, giả lập điện thoại | 390 × 844 | Qua toàn bộ hành trình |
| Chrome, giả lập điện thoại | 320 × 740 | Qua toàn bộ hành trình |

Kết quả cuối: **8 E2E thật qua**, gồm sáu hành trình trên, một hành trình mạng chậm và một kiểm tra menu liên hệ ngoài công cụ. Mười lượt phụ được chủ động bỏ qua để chỉ chạy mạng chậm/menu liên hệ một lần; hành trình chính vẫn chạy trên cả sáu cấu hình. **17 E2E dùng fixture** kiểm tra lỗi mạng, dữ liệu cũ, hủy tìm kiếm và cập nhật chậm cũng qua. **63 kiểm tra frontend**, typecheck frontend/admin và build frontend qua. API được build thành công ở đầu đợt và dùng bản đó để kiểm tra.

## Số đo và giới hạn

Mẫu API trực tiếp trên máy: tìm thiết bị 26–137 ms, so sánh ba model 30–36 ms. Đây là vài lượt đo đơn, không phải phép đo tải đồng thời hoặc p95 trên máy chủ công khai.

Ở lượt E2E cuối với mạng 1,5 Mbps, độ trễ 150 ms và CPU chậm 4 lần: tra cứu danh mục 1.428 ms; tra cứu nhóm cụ thể 422 ms; làm mới bảng so sánh 229 ms. Thời lượng sự kiện giao diện cao nhất ghi nhận 88 ms. Tổng dịch chuyển không gắn với thao tác gần đó giảm từ khoảng 0,712 ở kịch bản trước sửa xuống khoảng 0,000069. Đây là chỉ số tổng hợp trong kịch bản thử, không phải INP/CLS của khách thật hoặc số liệu CrUX. Firefox không cung cấp phép đo layout-shift trong lượt này.

Cơ sở dữ liệu được khóa chỉ đọc bằng `PGOPTIONS` cho API kiểm tra; các POST ghi analytics bị chặn ở trình duyệt. Số dòng và dấu vân tay nội dung trước/sau giống nhau trên bảy bảng catalog/quy tắc được đối chiếu: 75 danh mục, 3.474 nhóm, 6.465 biến thể, 18.262 thông số nổi bật và các bảng quy tắc/thông số còn lại. AI giữ mock, yêu cầu AI thật bị tắt trong API kiểm tra.

Chưa kiểm tra Safari/iOS thật, thiết bị vật lý, tải nhiều khách đồng thời, máy chủ công khai hoặc đóng gói triển khai standalone. Các thay đổi backend/AI khác phát sinh đồng thời trong workspace không thuộc bản sửa giao diện này.

## Chạy lại

Dùng API local kết nối dữ liệu hiện có với `PGOPTIONS=-c default_transaction_read_only=on -c statement_timeout=20000`, `AI_PROVIDER=mock`, `AI_LIVE_REQUESTS_ENABLED=false`. Không chạy seed/migration hoặc bộ E2E ghi catalog. API có thể ghi cảnh báo đồng bộ quyền khi thao tác bootstrap bị khóa chỉ đọc; các endpoint đọc vẫn phục vụ được.

Khởi động frontend production ở cổng 3100, API ở 4000, rồi từ thư mục gốc:

```powershell
node admin/node_modules/playwright/cli.js test --config admin/tests/real-public-tools.config.ts
```

Bộ kiểm tra chỉ chấp nhận hostname local. Có thể đặt `REAL_PUBLIC_TOOLS_BASE_URL` và `REAL_PRODUCT_API_BASE_URL` nếu dùng cổng khác. Ảnh chụp/số đo nằm trong `admin/tmp/qa-artifacts/real-public-tools-previews`; lỗi và trace trong `admin/tmp/qa-artifacts/real-public-tools`.

# Web Song Thành

Website công khai và trang quản trị dùng chung API và cơ sở dữ liệu PostgreSQL. Doanh số chỉ được ghi nhận sau khi quản lý duyệt đơn có minh chứng.

## Cấu trúc và vị trí chức năng

| Thư mục | Trách nhiệm |
| --- | --- |
| frontend/src/app | Route website công khai |
| frontend/src/features | Catalog, chi tiết model, so sánh, hỗ trợ lựa chọn, form liên hệ/báo giá, nội dung và animation |
| admin/src/app | Route CMS, không chứa nghiệp vụ chính |
| admin/src/features | Các màn hình theo phân hệ: product-domain, import-workspace, contact, customer, website-content, dashboard, operations |
| admin/src/components | Form, bảng, modal, bố cục và thành phần dùng chung |
| api/src/modules | Controller/DTO tiếp nhận request, service xử lý nghiệp vụ, repository truy vấn dữ liệu |
| api/src/common | Xác thực, kiểm tra quyền, audit, validation và xử lý lỗi |
| api/src/modules/public | Dữ liệu công khai: lọc danh mục, ghép thông tin model/giá/ảnh và menu |
| admin/src/lib/exportFile.ts | Xuất Excel/CSV, định dạng workbook và bảo vệ chuỗi công thức |
| frontend/src/features/product-detail | Chọn biến thể từ thuộc tính đã lưu; không suy diễn thông số từ mã hãng |
| api/migrations, api/seeds | Lịch sử schema và seed; không thay thế bản sao lưu dữ liệu |
| shared | Quy tắc thuần dùng chung giữa các ứng dụng |
| scripts/dev | Lệnh khởi động local |

**Đường đi nghiệp vụ:** chỉnh sửa sản phẩm tại admin/src/features/product-domain; import theo từng trường tại import-workspace; yêu cầu và hồ sơ khách tại contact/customer; thông báo, Công việc và SLA tại operations; báo cáo tại dashboard. API tương ứng nằm trong api/src/modules. Mỗi tài khoản giữ một active role; quyền được kiểm tra lại tại backend. Source thiếu dữ liệu kỹ thuật phải hiện chưa đủ thông tin, không suy đoán model hoặc tự đánh dấu đã xác minh.

NIA tra cứu và thực hiện thay đổi qua các service nghiệp vụ hiện có, kiểm tra quyền tại backend và gửi duyệt khi vai trò yêu cầu. Thông tin còn thiếu được hỏi ngay trong cuộc trao đổi. Xem [cấu hình, quy trình và giới hạn](docs/nia-agent-upgrade.md).

## Cài đặt trên máy mới

Dùng Node.js 24, npm và PostgreSQL 18. Giữ nguyên cấu trúc thư mục để cả ba ứng dụng tìm được mã dùng chung. Mở PowerShell tại thư mục chứa README này và chạy

~~~powershell
npm.cmd --prefix api ci
npm.cmd --prefix admin ci
npm.cmd --prefix frontend ci
Copy-Item api/.env.example api/.env
Copy-Item admin/.env.example admin/.env.local
Copy-Item frontend/.env.example frontend/.env.local
~~~

Chỉ tạo file cấu hình khi cài lần đầu. Nếu đã cấu hình, giữ nguyên các file môi trường đang dùng.

1. Trong **api/.env**, điền thông tin DATABASE_*, đặt hai khóa JWT ngẫu nhiên khác nhau và thay SUPER_ADMIN_PASSWORD trước khi tạo tài khoản.
2. Với cơ sở dữ liệu mới, làm theo [hướng dẫn khởi tạo](api/README.md). Đừng chạy lại schema nền hoặc seed trên cơ sở dữ liệu đang sử dụng.
3. Cấu hình [reCAPTCHA](docs/recaptcha.md). Khi chạy cục bộ chưa có khóa, đặt RECAPTCHA_ENABLED=false phía API và NEXT_PUBLIC_RECAPTCHA_ENABLED=false ở cả hai ứng dụng Next.js. Khi triển khai, bật lại và điền khóa hợp lệ.
4. Khi chưa cấu hình dịch vụ AI, đặt AI_LIVE_REQUESTS_ENABLED=false trong api/.env. Để gửi thông báo qua thư điện tử, cấu hình SMTP và OPERATIONS_EMAIL_ENABLED. Đặt NEXT_PUBLIC_PUBLIC_SITE_URL trong admin/.env.local thành địa chỉ website khách có thể truy cập trước khi tạo liên kết cho khách ngoài máy đang chạy.

## Chạy ứng dụng

Mở ba cửa sổ PowerShell tại thư mục gốc. Chạy một lệnh trong mỗi cửa sổ.

| Ứng dụng | Lệnh | Địa chỉ |
| --- | --- | --- |
| API | npm.cmd --prefix api run dev | http://localhost:4000/health |
| Trang quản trị | npm.cmd --prefix admin run dev | http://localhost:3001/admin/login |
| Website | npm.cmd --prefix frontend run dev | http://localhost:3000 |

Đăng nhập bằng tài khoản SUPER_ADMIN_EMAIL đã khởi tạo. Xem [hướng dẫn tiếp nhận, báo giá và chăm sóc](docs/huong-dan-cham-soc-song-thanh.md).

## Dữ liệu và vận hành

- Thư mục database chứa cấu trúc dữ liệu nền. Gói mã nguồn không kèm dữ liệu khách hàng, bản sao cơ sở dữ liệu đang chạy hay kho ảnh sản phẩm. Để hiện đầy đủ danh mục như trên máy phát triển, cần khôi phục dữ liệu và cấu hình API_STORAGE_ROOT trỏ đến kho ảnh tương ứng.
- Với từng ứng dụng, chạy npm.cmd run typecheck để kiểm tra kiểu dữ liệu. Chạy npm.cmd run build rồi npm.cmd start khi cần dùng bản biên dịch. Điền các biến NEXT_PUBLIC_* trước khi build.
- Chạy `npm.cmd --prefix api run check:nia` để kiểm tra luồng NIA, quyền và gửi duyệt. Bộ kiểm tra dùng PostgreSQL đã cấu hình, tạo dữ liệu thử trong giao dịch rồi hoàn tác; phần sinh phản hồi AI được giả lập, không gọi APIVN.
- Sao lưu cơ sở dữ liệu và kho tệp trước khi nâng cấp hệ thống. Không chỉnh sửa migration đã chạy.

# Web Song Thành

Source website và CMS của Song Thành: website công khai, trang quản trị và API dùng chung PostgreSQL. Mã nguồn giữ riêng trạng thái duyệt nội bộ và trạng thái công khai; không coi báo giá hoặc yêu cầu đã xử lý là đơn bán hàng.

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

NIA hỗ trợ tra cứu và chuẩn bị thay đổi qua các service nghiệp vụ hiện có, có kiểm tra quyền và xác nhận trước khi ghi. Xem [cấu hình, quy trình và giới hạn](docs/nia-agent-upgrade.md).

## Cài đặt

Đã dùng Node.js 24 và npm; PostgreSQL phải sẵn sàng. Cài dependency theo từng lockfile, không cài chung ở thư mục gốc:

~~~powershell
cd D:\WebSongThanh\api
npm.cmd ci
cd D:\WebSongThanh\admin
npm.cmd ci
cd D:\WebSongThanh\frontend
npm.cmd ci
~~~

- Sao chép **api/.env.example** thành **api/.env**; nhập DATABASE_*, JWT secrets, tài khoản quản trị và đường dẫn storage của môi trường.
- Tạo frontend/.env.local và admin/.env.local theo .env.example tương ứng; API local mặc định ở cổng 4000.
- Cấu hình reCAPTCHA theo [docs/recaptcha.md](docs/recaptcha.md). Secret chỉ ở backend; không đưa .env hoặc khóa thật vào source bàn giao.
- Với **DB mới**, xem [api/README.md](api/README.md), khôi phục schema nền, chạy seed:admin rồi migrate:latest. Với DB đang có dữ liệu: sao lưu và kiểm tra migration trước; không chạy seed/import/backfill để thử hệ thống.
- File media/database thực được lưu và sao lưu riêng, không nằm trong gói source. Giữ nguyên storage đang vận hành; có thể trỏ API_STORAGE_ROOT đến kho hiện có. Không xóa dữ liệu để cài lại source.

## Chạy và vận hành

Mở ba terminal, mỗi terminal chạy một ứng dụng:

~~~powershell
cd D:\WebSongThanh\api
npm.cmd run dev
~~~
~~~powershell
cd D:\WebSongThanh\admin
npm.cmd run dev
~~~
~~~powershell
cd D:\WebSongThanh\frontend
npm.cmd run dev
~~~

Website: http://localhost:3000. CMS: http://localhost:3001/admin/login. API: http://localhost:4000/health. Không tạo tài khoản/mật khẩu mặc định mới trên DB hiện hữu; dùng tài khoản được cấp.

Để chạy bản build, chạy npm.cmd run build rồi npm.cmd start trong từng ứng dụng. Cấu hình biến môi trường trước khi build Next.js vì các biến NEXT_PUBLIC_* được đóng vào bundle. Không cần chạy migration hoặc seed mỗi lần khởi động. Launcher scripts/dev/start-api-admin.bat giữ cấu hình API thật hiện có từ backend; không ghi đè provider hoặc API key.

## Kiểm thử và bàn giao

Bản làm việc chính là **project hiện tại, D:/WebSongThanh**. Các thay đổi source được thực hiện trực tiếp tại đây. Bộ kiểm thử tái sử dụng nằm trong `api/tests/`, `admin/tests/`, `frontend/tests/`; harness kiểm thử nằm trong `scripts/qa/`.

Để kiểm thử lại, dùng các lệnh hiện có ngay trong project và chuẩn bị dữ liệu thử trên database QA biệt lập. Harness `scripts/qa/run-nia-suite.mjs` dùng transport HTTP giả trong `api/tests/fixtures`, thay khóa thật bằng khóa QA tổng hợp, chọn endpoint QA không tồn tại và chặn HTTP ra ngoài ở tiến trình API. Không chạy test có ghi dữ liệu trên DB thật. Dữ liệu và file thử phải được chuẩn bị đầy đủ trước khi chạy. Lượt xác nhận ngày 06/12/2026 đạt 691 unit test backend, 26 unit test CMS, 63 test website và 115/115 E2E; toàn bộ dùng mock, không gọi API AI thật. Log, screenshot, report và bản build QA phát sinh đã được dọn sau kiểm thử.

Knip: npm.cmd run dead-code trong từng ứng dụng. Không dùng kết quả Knip làm lệnh xóa tự động: một số type phải được export để TypeScript phát declaration; OCR và các thành phần AI chưa dùng vẫn cần giữ. Không dùng npm audit fix --force vì có thể đổi phiên bản lớn hoặc phá luồng xuất Excel.

Các bộ frontend unit, PostgreSQL integration và Playwright kiểm tra dữ liệu, phân quyền, conflict, rollback, import, trạng thái duyệt/công bố, responsive và accessibility. Log, screenshot, cache, node_modules, .next, dist, file .env thật, DB dump và QA/debug tạm không phải source bàn giao và không được đưa vào Git. Giữ nguyên các thành phần AI đang phát triển riêng theo phạm vi đã thống nhất.

## Quy ước bảo trì

- Route/controller mỏng; giữ kiểm tra input, quyền, transaction và phiên bản tại đúng lớp hiện có.
- Dùng component và helper sẵn có; không nhân thêm abstraction cho một chỗ dùng.
- Giữ mã model hãng nguyên bản. SKU nội bộ không dùng làm mã hiển thị cho khách.
- Chỉ comment tiếng Việt khi cần giải thích ràng buộc nghiệp vụ; tránh comment lặp lại điều code đã thể hiện.
- Migration đã chạy không sửa/xóa. Sao lưu DB và storage trước khi thay schema hoặc xử lý dữ liệu hàng loạt.

## Kết nối AI qua APIVN (backend)

Adapter Responses dùng `fetch` với Base URL `https://apivn.vn/v1`, theo [tài liệu APIVN](https://apivn.vn/tai-lieu/goi-api/). Model mặc định là `gemini-3.8-flash`; kết quả nghiệm thu và giới hạn live nằm trong [hướng dẫn NIA](docs/nia-agent-upgrade.md).

Chỉ nhập cấu hình trong **`api/.env`** (file đã được Git bỏ qua):

```dotenv
AI_PROVIDER=openai
AI_LIVE_REQUESTS_ENABLED=true
OPENAI_BASE_URL=https://apivn.vn/v1
OPENAI_MODEL=gemini-3.8-flash
OPENAI_API_KEY=
```

Điền khóa APIVN vào `OPENAI_API_KEY`, thay khóa OpenAI cũ nếu đang có. Tên `OPENAI_*` và `AI_PROVIDER=openai` được giữ để tái sử dụng adapter tương thích, không có nghĩa request đi tới OpenAI. Không đặt khóa trong `.env.example`, biến `NEXT_PUBLIC_*`, frontend, log hoặc tài liệu. Base URL chỉ nhận HTTPS kết thúc bằng `/v1`, không chứa user/password, query hoặc fragment; redirect bị chặn. Không có gọi `/models`, preflight, fallback sang endpoint/provider khác hoặc retry tự động ở adapter. Lỗi upstream dừng công việc, không tự gửi lại; vòng gọi tool hợp lệ vẫn giữ giới hạn hiện có.

Sau khi thay cấu hình, dừng/chạy lại **backend** trong terminal đang quản lý API:

```powershell
cd D:\WebSongThanh\api
npm.cmd run build
npm.cmd start
```

Nếu chạy chế độ phát triển, dùng `npm.cmd run dev` thay hai lệnh build/start, hoặc launcher `scripts/dev/start-api-admin.bat`. Launcher đọc cấu hình AI từ `api/.env`, giữ nguyên cấu hình môi trường backend đã chọn. Các bộ kiểm thử dùng transport giả trong tiến trình QA riêng. Adapter không tự gọi AI để kiểm tra kết nối lúc khởi động; tác vụ AI thật dùng khóa backend và được tính phí theo nhà cung cấp.

`AI_PROVIDER=mock` không còn hợp lệ trong vận hành. Hạn mức token, hỗ trợ ảnh và định dạng JSON được mô tả trong `api/.env.example`.

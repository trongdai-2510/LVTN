# Song Thanh API

Backend NestJS + Knex + PostgreSQL cho website và trang quản trị Song Thanh.

## Chạy cục bộ

Chỉ chạy seed khi khởi tạo database mới và đã kiểm tra `SUPER_ADMIN_PASSWORD` trong `.env`. Không chạy seed trên database đang sử dụng.

```powershell
npm.cmd ci
Copy-Item .env.example .env
```

Điền biến môi trường trước. Tạo database trống bằng lệnh `createdb -h 127.0.0.1 -U postgres song_thanh_cms` và kiểm tra DATABASE_NAME trong .env trùng với tên này. Với **database mới, trống**, khôi phục schema nền bằng PostgreSQL client, tạo tài khoản/quyền nền trước, rồi chạy migration mới (một số migration cần các quyền nền này):

```powershell
psql -h 127.0.0.1 -U postgres -d song_thanh_cms -v ON_ERROR_STOP=1 -f ..\database\ddl\schema.sql
npm.cmd run seed:admin
npm.cmd run migrate:latest
npm.cmd run dev
```

API mặc định chạy tại `http://localhost:4000`. Hai endpoint kiểm tra sức khỏe là
`GET /health` và `GET /health/db`.

## Dữ liệu và migration

- Khi nâng cấp bản đang dùng, dừng API và các tiến trình ghi, sao lưu PostgreSQL và kiểm tra khôi phục trên DB riêng. Chạy `npm.cmd run migrate:latest` trong thư mục `api` trước khi khởi động mã mới. Chạy `npm.cmd run db:check` sau khi build và `npm.cmd run audit:role-boundaries` để kiểm tra phân quyền.
- Bốn migration `20261221` giữ các tên cũ của ghi chú và thông số dưới dạng view có thể ghi. `request_internal_note` chỉ thuộc một phiếu. `specification_group` chỉ thuộc một nhóm sản phẩm hoặc một biến thể. `specification_item` giữ giá trị thông số. Các view kiểm tra đúng phạm vi khi ghi.
- `selection_publication` lấy bản đã duyệt theo danh mục và kỳ công bố. Khi duyệt, cần cập nhật trạng thái phiên bản và tăng `epoch` trong cùng giao dịch. Quan hệ cha con, kỳ thuế trước và nguồn khôi phục có kiểm tra vòng lặp.
- PostgreSQL tự đồng bộ ảnh sản phẩm với `file_usage` khi thêm, thay, lưu trữ hoặc khôi phục ảnh. Chỉ sửa liên kết trên `product_group` và `product_image`. Không dùng thao tác dọn tệp để sửa sai liên kết.
- Nếu cần quay lại mã cũ, kiểm tra các migration trong batch trước khi rollback và chạy lại phiên bản API tương ứng. Rollback giữ các liên kết ảnh đã sửa để bảo vệ ảnh đang dùng. Muốn khôi phục đúng trạng thái trước nâng cấp, dùng bản sao lưu đã kiểm tra và đối chiếu các thay đổi phát sinh sau đó.

- `migrations/` là chuỗi thay đổi schema có thứ tự.
- `seeds/` chứa dữ liệu nền và tài khoản quản trị khởi tạo.
- `database/ddl/schema.sql` là schema nền lịch sử và ledger Knex tương ứng, không chứa dữ liệu kinh doanh. Chỉ khôi phục vào database trống; luôn chạy migration mới sau snapshot. Không dùng số migration của snapshot để kết luận môi trường hiện tại đã cập nhật.
- Không chạy các script `import:*` hoặc `backfill:*` với `--apply` nếu chưa sao lưu
  và kiểm tra kết quả dry-run.

## Lưu file

Đặt `FILE_STORAGE_DRIVER=local` để phát triển ngoại tuyến, hoặc `r2` cùng đầy đủ
biến môi trường R2 cho môi trường thật. Với kho ảnh cục bộ lớn, đặt
`API_STORAGE_ROOT` ngoài repository để công cụ build và tìm kiếm không quét media.

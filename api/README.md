# Song Thanh API

Backend NestJS + Knex + PostgreSQL cho website và trang quản trị Song Thanh.

## Chạy cục bộ

Chỉ chạy seed khi khởi tạo database mới và đã kiểm tra `SUPER_ADMIN_PASSWORD` trong `.env`. Không chạy seed trên database đang sử dụng.

```powershell
npm.cmd ci
Copy-Item .env.example .env
```

Điền biến môi trường trước. Với **database mới, trống**, khôi phục schema nền bằng PostgreSQL client, tạo tài khoản/quyền nền trước, rồi chạy migration mới (một số migration cần các quyền nền này):

```powershell
psql -h 127.0.0.1 -U postgres -d ten_database_moi -v ON_ERROR_STOP=1 -f ..\database\ddl\schema.sql
npm.cmd run seed:admin
npm.cmd run migrate:latest
npm.cmd run dev
```

API mặc định chạy tại `http://localhost:4000`. Hai endpoint kiểm tra sức khỏe là
`GET /health` và `GET /health/db`.

## Kiểm tra

```powershell
npm.cmd run typecheck
npm.cmd run test:unit
npm.cmd run build
```

Bộ kiểm thử nằm ngay trong project: `api/tests/`, `admin/tests/`, `frontend/tests/` và `scripts/qa/`. Chỉ chạy các test ghi dữ liệu trên DB QA biệt lập, với transport HTTP giả trong thư mục kiểm thử, endpoint QA và khóa tổng hợp; lớp chặn mạng ngoài luôn được bật. Xem README gốc để biết vị trí harness và kết quả hồi quy.

## Dữ liệu và migration

- `migrations/` là chuỗi thay đổi schema có thứ tự.
- `seeds/` chứa dữ liệu nền và tài khoản quản trị khởi tạo.
- `database/ddl/schema.sql` là schema nền lịch sử và ledger Knex tương ứng, không chứa dữ liệu kinh doanh. Chỉ khôi phục vào database trống; luôn chạy migration mới sau snapshot. Không dùng số migration của snapshot để kết luận môi trường hiện tại đã cập nhật.
- Không chạy các script `import:*` hoặc `backfill:*` với `--apply` nếu chưa sao lưu
  và kiểm tra kết quả dry-run.

## Lưu file

Đặt `FILE_STORAGE_DRIVER=local` để phát triển ngoại tuyến, hoặc `r2` cùng đầy đủ
biến môi trường R2 cho môi trường thật. Với kho ảnh cục bộ lớn, đặt
`API_STORAGE_ROOT` ngoài repository để công cụ build và tìm kiếm không quét media.

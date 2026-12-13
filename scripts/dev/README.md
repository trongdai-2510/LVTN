# Local Dev Scripts

Khởi động API và Admin theo cấu hình AI trong `api/.env`:

```bat
scripts\dev\start-api-admin.bat
```

Launcher đọc cấu hình AI từ `api/.env` và giữ nguyên biến môi trường backend đã cấu hình trong terminal. Với cấu hình đang dùng, NIA gọi API thật; khóa chỉ nằm ở backend. Trang NIA ở `/admin/nia`, theo quyền `ai.use` và quyền nghiệp vụ hiện tại. QA dùng transport HTTP giả trong thư mục kiểm thử, khóa tổng hợp và DB riêng; không có Mock provider trong vận hành.

After schema changes:

```bat
cd /d D:\WebSongThanh\api
npm.cmd run migrate:latest
```

Backfill product highlight specs if the local database was restored or recreated:

```bat
cd /d D:\WebSongThanh\api
npm.cmd run backfill:product-highlights -- --apply
```

Start frontend in a separate terminal:

```bat
cd /d D:\WebSongThanh\frontend
npm.cmd run dev
```

Stop stuck ports:

```bat
scripts\dev\stop-dev-ports.bat
```

Clean admin cache:

```bat
scripts\dev\clean-admin-cache.bat
```

Admin:

```txt
http://localhost:3001/admin/login
```

Frontend:

```txt
http://localhost:3000
```

API:

```txt
http://localhost:4000
```

Tài khoản quản trị khởi tạo lấy từ các biến `SUPER_ADMIN_*` trong `api/.env` khi chạy seed trên database mới. Không dùng mật khẩu mặc định của seed cho môi trường bàn giao.

End-user smoke QA:

```bat
node scripts\qa\end-user-smoke.mjs
```

API contract smoke QA:

```bat
node scripts\qa\api-contract-smoke.mjs
```

Admin route smoke QA:

```bat
node scripts\qa\admin-route-smoke.mjs
```

Public UI smoke QA:

```bat
node scripts\qa\public-ui-smoke.mjs
```

QA import fixture:

```txt
scripts\qa\fixtures\qa-import-mapping-profile.csv
```

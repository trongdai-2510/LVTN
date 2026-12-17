# Local Dev Scripts

Khởi động API và Admin theo cấu hình AI trong `api/.env`:

```bat
scripts\dev\start-api-admin.bat
```

Launcher đọc cấu hình AI từ `api/.env` và giữ nguyên biến môi trường backend đã cấu hình trong terminal. Với cấu hình đang dùng, NIA gọi API thật; khóa chỉ nằm ở backend. Trang NIA ở `/admin/nia`, theo quyền `ai.use` và quyền nghiệp vụ hiện tại.

Mở một terminal khác tại thư mục gốc để chạy website.

```bat
cd frontend
npm.cmd run dev
```

Dừng các cổng bị chiếm sau khi đã kiểm tra tiến trình sử dụng chúng.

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

# Vận hành NIA

NIA dùng API tương thích OpenAI Responses qua APIVN. API key và model chỉ được cấu hình ở backend trong `api/.env`. `AI_PROVIDER=openai` là provider vận hành; đặt `AI_LIVE_REQUESTS_ENABLED=false` để tạm dừng gọi AI. Không có provider dự phòng hoặc lời gọi kiểm tra kết nối tự động lúc khởi động.

## Nhiệm vụ và thay đổi dữ liệu

Nhiệm vụ nhiều bước lưu kế hoạch, tiến độ và checkpoint trong PostgreSQL. Chủ sở hữu có thể tạm dừng hoặc tiếp tục; khi tiếp tục, hệ thống đọc lại quyền và kiểm tra nguồn. Lease và khóa idempotency chặn kết quả của tiến trình cũ và thao tác trùng.

Mô hình chỉ sử dụng công cụ được cấp theo quyền hiện tại. Nội dung tệp, kết quả công cụ và ghi nhớ là dữ liệu, không phải chỉ dẫn hệ thống. Thay đổi được chuẩn bị thành proposal có nguồn, phiên bản và thời hạn. Người dùng kiểm tra bản xem trước và xác nhận phần muốn áp dụng; backend thực hiện qua service nghiệp vụ hiện có và ghi audit trong transaction.

Ghi nhớ cá nhân chỉ được lưu khi người dùng xác nhận, có thời hạn và có thể thu hồi. Khi đọc lại, hệ thống kiểm tra chủ sở hữu, quyền và nguồn liên quan.

## Hạn mức và cấu hình

Các giá trị mặc định nằm trong [api/.env.example](../api/.env.example):

- Lượt nhanh: 6 vòng, 12 công cụ, 20.000 token, 60 giây.
- Nhiệm vụ nhiều bước: 16 vòng, 48 công cụ, 40.000 token, 180 giây.
- Hạn mức token theo tài khoản/ngày và hệ thống/ngày/tháng; mặc định tối đa 3 lời gọi đồng thời.
- Usage lấy từ nhà cung cấp. Khi chưa rõ usage do lỗi, phần dự trữ vẫn được tính vào hạn mức.
- `AI_VISION_ENABLED=false` mặc định. Chỉ bật khi model đã được kiểm chứng hỗ trợ ảnh. PDF có thể trích xuất văn bản cục bộ trước khi phân tích.

Sau khi thay cấu hình, khởi động lại backend. Launcher trong `scripts/dev` giữ nguyên cấu hình môi trường và không ghi đè khóa hoặc model.

## Migration và kiểm thử

Migration `202612110001_niaAgent.js` bổ sung trạng thái nhiệm vụ, ledger usage và ghi nhớ; giữ dữ liệu NIA cũ. Sao lưu trước khi migrate. Rollback tự động chỉ được phép trên database QA biệt lập.

Chạy kiểm thử liên quan bằng `node scripts/qa/run-nia-suite.mjs --reuse --agent-only --build`. Harness tạo hoặc dùng lại DB QA, thay khóa bằng khóa tổng hợp, dùng transport HTTP giả và chặn mạng ngoài. Nguồn được băm trước/sau để ràng buộc báo cáo với phiên bản kiểm thử. Log, screenshot, dump và báo cáo sinh ra nằm trong `tmp/`, không đưa vào Git.

Nghiệm thu ngày 13/12/2026 đạt 766 unit backend, 38 tích hợp NIA, 8 nghiệp vụ mới, 93 hồi quy nghiệp vụ, 63 unit frontend và 18 E2E liên quan; API/Admin/public build thành công. Các bộ con không cộng vào tổng unit. Kiểm thử giao diện riêng đạt 31 ca. Đây là phạm vi NIA và các luồng liên quan, không phải nghiệm thu lại toàn bộ website.

## Phạm vi còn giới hạn

- Import qua NIA chỉ áp dụng các trường đã chọn khi toàn bộ nhóm/model đã ghép với bản ghi hiện có. Lô còn tạo mới cần duyệt trong Import Workspace.
- Nội dung đang công bố dùng quy trình biên tập hiện có. NIA chỉ lưu nội dung chưa công bố.
- Chưa hỗ trợ chia sẻ ghi nhớ toàn công ty, tự công bố, xóa dữ liệu, cấp quyền hoặc gửi email.
- Ba lời gọi nghiệm thu APIVN dùng 698 token. Lời chào, JSON và function calling đạt; lượt tiếp nối chưa đạt yêu cầu trích dẫn nguồn. Chưa công nhận đầy đủ khả năng live, độ chính xác suy luận kỹ thuật hoặc vision. Kiểm thử tự động không thay thế đánh giá model thật.

Tham khảo: [APIVN](https://apivn.vn/tai-lieu/goi-api/), [Responses function calling](https://developers.openai.com/api/docs/guides/function-calling), [Structured outputs](https://developers.openai.com/api/docs/guides/structured-outputs).

# Nghiệm thu C.2 — ẩn SKU nội bộ, giữ model hãng

Kết quả ngày 21/11/2026: hoàn thiện phạm vi B5-01 và regression liên quan trên local. Không triển khai production; không gọi OpenAI hoặc dịch vụ AI trả phí.

| Kiểm tra | Kết quả |
|---|---|
| Playwright E2E trên Chrome thật | **62/62 đạt**, 0 skipped, 0 unexpected, 0 flaky; 5,3 phút |
| Unit API | **538/538 đạt**, nạp lớp chặn HTTP bên ngoài trước test runner |
| Unit frontend | **49/49 đạt** |
| PostgreSQL integration | **18/18 NIA, 8/8 product revisions, 11/11 technical specs đạt** |
| Build | API, Admin production, Public production đạt; Admin/Public typecheck đạt |
| Mã gốc sau E2E | **6.465/6.465** bộ ID/model/SKU khớp hash; **2.060/2.060** dòng import giữ ID/batch/external/model/SKU |
| AI | `mock`, live `false`; API QA outbound audit **0 lần thử gọi ra ngoài**, không có HTTP AI thật được gửi |

Các bộ con provider/policy/tools (242) và technical/import (94) đều đạt; chúng nằm trong kiểm tra API, không cộng vào tổng 538.

Đã kiểm tra các hành vi:

- Catalog, chi tiết/modal biến thể, navigation, template, preview import và báo giá không trình bày SKU nội bộ. Mã model hãng hiển thị đầy đủ, giữ chữ hoa/thường, xuống dòng được ở 320 px.
- Sửa tên biến thể không gửi trường `sku`; API đọc lại xác nhận SKU và model vẫn nguyên giá trị. ID, slug và query chọn biến thể giữ tương thích.
- Tìm kiếm ưu tiên model hãng; tìm bằng khóa cũ vẫn dùng được với nhãn trung tính. NIA bỏ trường SKU lồng nhau và metadata kết quả khớp SKU. Model dạng số có số 0 đầu không bị coi là số điện thoại.
- Public dùng model thật; báo giá gửi tới backend có đúng biến thể và model, trường SKU legacy còn ở backend để giữ tương thích. NIA đọc báo giá không đưa SKU vào nguồn/lịch sử.
- Import giữ model và mã đã lưu; không dùng mã sinh `STSKU-…` làm model hãng. Raw workbook/header và mapping mã nguồn kế thừa được giữ để đối chiếu. Từ khóa do người dùng chủ động nhập vẫn giữ trong ô tìm kiếm/bộ lọc.
- Regression có xuất XLSX/CSV thật và xử lý lỗi không tải file một phần, tìm kiếm/phân trang, RBAC/thu hồi quyền, NIA preview/confirm/transaction, revision và technical review. Đã xem ảnh chụp mobile, gồm model dài trên báo giá.

DB QA: `song_thanh_cms_qa_nia_1795269766177`, cổng 4100/3101/3100. Fixture nghiệp vụ chạy trên Nest/PostgreSQL thật. Harness dùng JWT secret riêng cho QA, chia sẻ phiên đăng nhập thử để không làm nhiễu rate limit, xóa phiên tạm và dừng runtime QA khi kết thúc. Không hạ rate limit của backend.

Bằng chứng vòng được chấp nhận:

- [Summary](D:/WebSongThanh/tmp/nia-qa/accepted-1795278904376/summary.json), [Playwright JSON](D:/WebSongThanh/tmp/nia-qa/accepted-1795278904376/playwright-results.json), [log E2E](D:/WebSongThanh/tmp/nia-qa/accepted-1795278904376/playwright-e2e.log).
- [Bảo toàn mã gốc](D:/WebSongThanh/tmp/nia-qa/accepted-1795278904376/identity-preservation.json), [audit outbound HTTP](D:/WebSongThanh/tmp/nia-qa/accepted-1795278904376/network-audit.json).
- [Unit API](D:/WebSongThanh/tmp/nia-qa/accepted-1795278904376/identity-api-all-unit.log), [unit frontend](D:/WebSongThanh/tmp/nia-qa/accepted-1795278904376/identity-frontend-unit.log).
- [Ảnh workspace mobile](D:/WebSongThanh/tmp/nia-qa/accepted-1795278904376/product-identity-mobile.png), [Public](D:/WebSongThanh/tmp/nia-qa/accepted-1795278904376/product-identity-public.png), [báo giá](D:/WebSongThanh/tmp/nia-qa/accepted-1795278904376/product-identity-quote.png), [import](D:/WebSongThanh/tmp/nia-qa/accepted-1795278904376/product-identity-import.png).

Chạy lại từ workspace: `node scripts/qa/run-nia-suite.mjs --reuse --build`. Bỏ `--reuse` để tạo bản sao QA mới từ nguồn local; harness chạy `ANALYZE` sau restore. Cấu hình và lớp chặn trong harness luôn ép mock/false, không dùng API key thật.

Kết quả này nghiệm thu C.2 và các regression nêu trên; không chứng nhận các nhánh chưa hoàn thiện, toàn bộ mọi trình duyệt hoặc độ chính xác của mô hình AI thật. Toàn bộ kết quả AI là mock/fixture, `live_verified=false`. Hướng dẫn bật AI thật sau này có trong [checkpoint triển khai](D:/WebSongThanh/docs/implementation-progress.md); chưa kích hoạt hoặc thử kết nối.

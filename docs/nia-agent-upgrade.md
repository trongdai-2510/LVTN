# Vận hành NIA

NIA dùng API tương thích OpenAI Responses qua APIVN. API key và model chỉ được cấu hình ở backend trong `api/.env`. `AI_PROVIDER=openai` là provider vận hành; đặt `AI_LIVE_REQUESTS_ENABLED=false` để tạm dừng gọi AI. Không có provider dự phòng hoặc lời gọi kiểm tra kết nối tự động lúc khởi động.

## Nhiệm vụ và thay đổi dữ liệu

Nhiệm vụ nhiều bước lưu kế hoạch, tiến độ và checkpoint trong PostgreSQL. Chủ sở hữu có thể tạm dừng hoặc tiếp tục; khi tiếp tục, hệ thống đọc lại quyền và kiểm tra nguồn. Lease và khóa idempotency chặn kết quả của tiến trình cũ và thao tác trùng.

Mỗi lượt nhận danh tính và vai trò đang đăng nhập từ backend. Mô hình chỉ sử dụng công cụ được cấp theo quyền hiện tại. Nội dung tệp, kết quả công cụ và ghi nhớ là dữ liệu, không phải chỉ dẫn hệ thống. Thay đổi được chuẩn bị thành proposal có nguồn, phiên bản và thời hạn. Khi được giao làm hoặc sửa, NIA có thể thực hiện proposal trong cùng nhiệm vụ: Super Admin công bố bản sửa hợp lệ; tài khoản khác đi qua quy trình duyệt sản phẩm hiện có. Yêu cầu chỉ kiểm tra hoặc chỉ chuẩn bị không tự áp dụng. Backend kiểm tra lại quyền, nguồn, thời hạn và lease trong transaction nghiệp vụ.

Chat không hiển thị JSON nguồn, token hoặc form lưu ghi nhớ. Mục quản lý ghi nhớ cũ vẫn cho phép xem và thu hồi. Khi đọc ghi nhớ, hệ thống kiểm tra chủ sở hữu, quyền và nguồn liên quan.

Liên kết công việc từ Tổng quan mở kèm hướng dẫn, điều kiện kết thúc và tiến độ lấy từ nguồn. Nút “Nhờ NIA hỗ trợ” gửi ngữ cảnh bản ghi, không yêu cầu người dùng viết prompt kỹ thuật. Kết quả thiếu dữ liệu vẫn là chưa hoàn tất; lỗi công bố hiện tại thẻ thay đổi và phân biệt bản sửa đã lưu với bước công bố thất bại.

Mỗi nguồn công việc có câu giao việc phù hợp. Backend đọc lại đúng công việc theo quyền và phạm vi trách nhiệm, xác định sản phẩm cha của thay đổi; không tin ID nguồn do giao diện tự khai. Hội thoại hiển thị tên việc, phần còn vướng và bước đang xử lý. Việc khác mở hội thoại riêng; nếu đang chạy thì chờ việc hiện tại dừng hoặc kết thúc. Hai thao tác điều khiển có giải thích riêng: tạm dừng để tiếp tục và kết thúc phần chưa thực hiện.

Tab Thông tin sản phẩm hiển thị mã/model và các giá trị thông số hiện có, mở biểu mẫu chung để xem đầy đủ hoặc chỉnh sửa. Sản phẩm chưa có model thêm mã và thông số ban đầu cùng lúc. Thông số nguồn được đặt trước phần nổi bật; bản thông tin chưa lưu được giữ lại khi mở xem model. Các danh sách quản trị dùng chung phân trang đánh số, có bố cục gọn trên điện thoại.

Tự gán media yêu cầu mã model khớp đầy đủ với tên/đường dẫn tệp hoặc mã quan sát được. Mã gần giống như SCU/SCUE2 không đủ căn cứ; NIA không tự gán. Xác nhận thủ công tiếp tục dùng quy trình media hiện có.

Thay đổi sản phẩm cũ có thể được đối chiếu ngay tại trang sản phẩm. Phần đã có sẵn chỉ đóng yêu cầu; phần còn thiếu được áp dụng qua bản sửa mới trong cùng transaction, rồi đóng yêu cầu cũ. Với thư viện ảnh, giữ các ảnh mới thêm sau lần gửi trước. Dấu nguồn được kiểm tra lại khi áp dụng; nội dung xung đột cần người dùng quyết định. NIA chỉ tự giải quyết phần không xung đột theo câu giao việc hiện tại và lease đang chạy; không tự chọn bỏ thay đổi.

## Hạn mức và cấu hình

Các giá trị mặc định nằm trong [api/.env.example](../api/.env.example):

- Lượt nhanh: 6 vòng, 12 công cụ, 20.000 token, 60 giây.
- Nhiệm vụ nhiều bước: 16 vòng, 48 công cụ, 250.000 token, 180 giây mỗi lượt xử lý. Người dùng chủ động tiếp tục sẽ có thêm một lượt với giới hạn tương ứng, giữ tiến độ và ledger tích lũy.
- Tài khoản/ngày: 2.000.000 token; hệ thống/ngày: 5.000.000; hệ thống/tháng: 50.000.000. Mặc định tối đa 3 lời gọi đồng thời. Các biến môi trường được ưu tiên nếu đã cấu hình.
- Usage lấy từ nhà cung cấp. Khi chưa rõ usage do lỗi, phần dự trữ vẫn được tính vào hạn mức.
- `AI_VISION_ENABLED=false` mặc định. Chỉ bật khi model đã được kiểm chứng hỗ trợ ảnh. PDF có thể trích xuất văn bản cục bộ trước khi phân tích.

Sau khi thay cấu hình, khởi động lại backend. Launcher trong `scripts/dev` giữ nguyên cấu hình môi trường và không ghi đè khóa hoặc model.

## Migration và kiểm thử

Migration `202612110001_niaAgent.js` bổ sung trạng thái nhiệm vụ, ledger usage và ghi nhớ; giữ dữ liệu NIA cũ. Sao lưu trước khi migrate. Rollback tự động chỉ được phép trên database QA biệt lập.

Chạy kiểm thử liên quan bằng `node scripts/qa/run-nia-suite.mjs --reuse --agent-only --build`. Harness tạo hoặc dùng lại DB QA, thay khóa bằng khóa tổng hợp, dùng transport HTTP giả và chặn mạng ngoài. Nguồn được băm trước/sau để ràng buộc báo cáo với phiên bản kiểm thử. Log, screenshot, dump và báo cáo sinh ra nằm trong `tmp/`, không đưa vào Git.

Nghiệm thu ngày 13/12/2026 đạt 766 unit backend, 38 tích hợp NIA, 8 nghiệp vụ mới, 93 hồi quy nghiệp vụ, 63 unit frontend và 18 E2E liên quan; API/Admin/public build thành công. Các bộ con không cộng vào tổng unit. Kiểm thử giao diện riêng đạt 31 ca. Đây là phạm vi NIA và các luồng liên quan, không phải nghiệm thu lại toàn bộ website.

Ngày 14/12/2026: bộ kiểm tra tập trung và hồi quy đạt 459 ca, gồm phân quyền hiện tại, ngữ cảnh công việc sau khi thu hồi quyền, chống thực hiện trùng, tiếp tục sau giới hạn vòng, nguồn sau khi tự cập nhật, chặn gán nhầm mã media và giải quyết thay đổi sản phẩm cũ. Kiểm tra giao diện Tổng quan/NIA/sản phẩm/báo cáo đạt 57 ca; 5 ca unit hướng dẫn hoàn thiện sản phẩm và 14 E2E trên backend/DB QA thật đạt. E2E xác nhận tạo model đầu tiên kèm thông số từ tab Thông tin, cập nhật 15 model qua duyệt và tải lại trạng thái đã công bố. API/Admin typecheck thành công. Các bộ con không cộng vào tổng hồi quy backend.

Đã công bố lại thành công bản sửa ảnh `01_SCUE.webp` được xác nhận trước đó; kiểm tra dữ liệu lưu có đúng một liên kết ảnh SCUE2 và một file usage còn hiệu lực. Lỗi thư viện cũ thiếu file usage được sửa tại repository dùng chung.

NIA thực hiện được câu “Xử lý giúp tôi thay đổi còn vướng của sản phẩm này” trên sản phẩm Ống luồn đàn hồi: đọc đối chiếu, áp dụng ảnh còn thiếu và đóng yêu cầu cũ. Sau khi đối chiếu sáu yêu cầu cùng loại còn lại, một yêu cầu đã có nội dung đúng được đóng, năm yêu cầu được áp dụng bổ sung ảnh. Hàng chờ thay đổi sản phẩm còn 0; kiểm tra trước/sau xác nhận không mất ảnh đang có. Các tệp media còn thiếu mã đích vẫn cần xác minh; không ghi nhận cả đợt media đã xong.

Đã kiểm tra lại qua APIVN bằng ngữ cảnh công việc cụ thể và câu hỏi thông thường “Kiểm tra việc này đã xong chưa, còn cần tôi làm gì không?”. NIA đọc đúng nguồn thay đổi đã xử lý của Ống luồn đàn hồi, trả lời đã hoàn tất và không tạo thao tác cập nhật mới.

## Phạm vi còn giới hạn

- Import qua NIA chỉ áp dụng các trường đã chọn khi toàn bộ nhóm/model đã ghép với bản ghi hiện có. Lô còn tạo mới cần duyệt trong Import Workspace.
- Nội dung đang công bố dùng quy trình biên tập hiện có. NIA chỉ lưu nội dung chưa công bố.
- Chưa hỗ trợ chia sẻ ghi nhớ toàn công ty, xóa dữ liệu, cấp quyền hoặc gửi email qua NIA.
- Đã thử APIVN với câu giao việc thông thường và nguồn công việc thật. Các ảnh thiếu model tương ứng trong danh mục vẫn chưa thể tự hoàn tất; cần hỏi đúng thông tin còn thiếu. Chưa nghiệm thu độ chính xác suy luận kỹ thuật hoặc vision. Kiểm thử tự động không thay thế đánh giá model thật.

Tham khảo: [APIVN](https://apivn.vn/tai-lieu/goi-api/), [Responses function calling](https://developers.openai.com/api/docs/guides/function-calling), [Structured outputs](https://developers.openai.com/api/docs/guides/structured-outputs).

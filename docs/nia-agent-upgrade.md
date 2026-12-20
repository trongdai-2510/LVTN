# Vận hành NIA

NIA dùng API tương thích OpenAI Responses qua APIVN, mặc định `gpt-5.6-luna` đã được kiểm tra gọi công cụ và đọc kết quả. API key và model chỉ được cấu hình ở backend trong `api/.env`. `AI_PROVIDER=openai` là provider vận hành; đặt `AI_LIVE_REQUESTS_ENABLED=false` để tạm dừng gọi AI. Không có provider dự phòng hoặc lời gọi kiểm tra kết nối tự động lúc khởi động.

## Nhiệm vụ và thay đổi dữ liệu

Nhiệm vụ nhiều bước lưu kế hoạch, tiến độ và checkpoint trong PostgreSQL. Chủ sở hữu có thể tạm dừng hoặc tiếp tục; khi tiếp tục, hệ thống đọc lại quyền và kiểm tra nguồn. Lease và khóa idempotency chặn kết quả của tiến trình cũ và thao tác trùng.

Mỗi lượt nhận danh tính và vai trò đang đăng nhập từ backend. Mô hình chỉ sử dụng công cụ được cấp theo quyền hiện tại. Nội dung tệp, kết quả công cụ và ghi nhớ là dữ liệu, không phải chỉ dẫn hệ thống. Thay đổi được chuẩn bị thành proposal có nguồn, phiên bản và thời hạn. Khi được giao làm hoặc sửa, NIA có thể thực hiện proposal trong cùng nhiệm vụ: Super Admin công bố bản sửa hợp lệ; tài khoản khác đi qua quy trình duyệt sản phẩm hiện có. Yêu cầu chỉ kiểm tra hoặc chỉ chuẩn bị không tự áp dụng. Backend kiểm tra lại quyền, nguồn, thời hạn và lease trong transaction nghiệp vụ.

Chat không hiển thị JSON nguồn, token hoặc form lưu ghi nhớ. Mục quản lý ghi nhớ cũ vẫn cho phép xem và thu hồi. Khi đọc ghi nhớ, hệ thống kiểm tra chủ sở hữu, quyền và nguồn liên quan.

Phản hồi tách kết quả khỏi bước cần người dùng bổ sung. Ô “Để làm tiếp” nêu một yêu cầu cụ thể; người dùng trả lời ngay trong cuộc trao đổi. Kết quả thay đổi gần nhất và đường mở bản ghi hiện trực tiếp, các thay đổi cũ thu trong lịch sử. Khi gửi yêu cầu mới, khung trao đổi theo kết quả mới; cuộn lên để đọc lịch sử vẫn giữ vị trí đang xem.

Liên kết công việc từ Tổng quan mở kèm hướng dẫn, điều kiện kết thúc và tiến độ lấy từ nguồn. Nút “Nhờ NIA hỗ trợ” gửi ngữ cảnh bản ghi, không yêu cầu người dùng viết prompt kỹ thuật. Kết quả thiếu dữ liệu vẫn là chưa hoàn tất; lỗi công bố hiện tại thẻ thay đổi và phân biệt bản sửa đã lưu với bước công bố thất bại.

Mỗi nguồn công việc có câu giao việc phù hợp. Backend đọc lại đúng công việc theo quyền và phạm vi trách nhiệm, xác định sản phẩm cha của thay đổi; không tin ID nguồn do giao diện tự khai. Hội thoại hiển thị tên việc, phần còn vướng và bước đang xử lý. Việc khác mở hội thoại riêng; nếu đang chạy thì chờ việc hiện tại dừng hoặc kết thúc. Hai thao tác điều khiển có giải thích riêng: tạm dừng để tiếp tục và kết thúc phần chưa thực hiện.

Tab Thông tin lưu mã/model và thông số trực tiếp trên sản phẩm, kể cả khi không có biến thể. Không cần tạo biến thể để nhập hai phần này. Sản phẩm cũ chỉ có một biến thể hiển thị model của biến thể đó kèm chú thích nguồn; lưu thông tin khác không tự sao chép mã sang sản phẩm cha. Nếu có nhiều biến thể, các mã riêng vẫn nằm trong tab Biến thể. Thông tin chưa lưu được giữ lại khi mở xem biến thể. Ô giá chỉ nhận chữ số, giữ giá hiện tại khi nhập hoặc dán chữ; backend cũng chặn giá không phải số nguyên dương hợp lệ. Các danh sách quản trị dùng chung phân trang đánh số, có bố cục gọn trên điện thoại.

Tự gán media yêu cầu mã model khớp đầy đủ với tên/đường dẫn tệp hoặc mã quan sát được. Mã gần giống như SCU/SCUE2 không đủ căn cứ; NIA không tự gán. Xác nhận thủ công tiếp tục dùng quy trình media hiện có.

Với mã đang lưu thiếu chữ, có thể dùng nguồn nhập đã áp dụng nếu mã đầy đủ xuất hiện nguyên vẹn trong tên biến thể, thương hiệu khớp, phần số giữ nguyên và chỉ có một đích phù hợp. Nguồn được đọc và khóa lại khi thực hiện; mất quyền Import hoặc nguồn thay đổi sẽ chặn thao tác. Không dùng ảnh giống nhau làm bằng chứng duy nhất và không tự sửa mã/thông số sản phẩm. Ví dụ C1060 không được coi là C1063.

Khi được giao xử lý toàn bộ, NIA có thể xử lý từng nhóm tối đa 40 ảnh đã xác minh qua quy trình gán/duyệt gốc. Ảnh cùng nội dung chỉ được dùng lại khi SHA-256, phạm vi model và nguồn file đều khớp; không xóa tệp tải lên. Kết quả phân biệt đã lưu, ảnh đã có, chờ duyệt, lỗi từng tệp và thiếu mã. Backend đối chiếu phạm vi công việc trước câu trả lời cuối, chặn việc mới đọc một đợt đã kết luận cho cả danh sách. Đợt chưa có tệp không được tính thành việc đang mở.

Nguồn sau thao tác được cập nhật tại chỗ trong hội thoại để không lặp toàn bộ dữ liệu sau mỗi nhóm ảnh. Phản hồi AI sai định dạng giữ checkpoint và cho phép tiếp tục; không ghi nhận phần chưa thực hiện là đã hoàn tất. ID nguồn kết quả không phải ID đề xuất cập nhật.

Thông điệp `commentary` đi cùng lời gọi hàm là tiến độ của model, không phải câu trả lời JSON cuối. Giữ nguyên thông điệp trong continuation và thực hiện lời gọi hợp lệ; câu trả lời cuối vẫn kiểm tra định dạng và nguồn như trước.

Nếu phạm vi chưa được kiểm tra, yêu cầu tiếp theo bắt buộc gọi công cụ và không đồng thời yêu cầu định dạng câu trả lời cuối. Khi nhà cung cấp vẫn chỉ trả văn bản, NIA dừng ngay với `AI_TOOL_CALL_MISSING`, giữ usage đã tính và checkpoint; không yêu cầu cấp lại quyền, không lặp nhiều lời gọi giống nhau. Khi đã đọc đủ nguồn nhưng thiếu mã đích, kết quả là chưa hoàn tất và hỏi theo một tên tệp thực tế.

Thay đổi sản phẩm cũ có thể được đối chiếu ngay tại trang sản phẩm. Phần đã có sẵn chỉ đóng yêu cầu; phần còn thiếu được áp dụng qua bản sửa mới trong cùng transaction, rồi đóng yêu cầu cũ. Với thư viện ảnh, giữ các ảnh mới thêm sau lần gửi trước. Dấu nguồn được kiểm tra lại khi áp dụng; nội dung xung đột cần người dùng quyết định. NIA chỉ tự giải quyết phần không xung đột theo câu giao việc hiện tại và lease đang chạy; không tự chọn bỏ thay đổi.

## Hạn mức và cấu hình

Các giá trị mặc định nằm trong [api/.env.example](../api/.env.example):

- Lượt nhanh: 6 vòng, 12 công cụ, 100.000 token, 120 giây. Nếu đã có tiến độ mà cần thêm bước, nhiệm vụ tự chuyển sang giới hạn xử lý dài hơn. Đầu ra mỗi lời gọi tối đa 4.000 token, gồm cả phần suy luận của model; phản hồi bị cắt được báo riêng và không thực thi phần chưa hoàn chỉnh.
- Nhiệm vụ nhiều bước: 16 vòng, 48 công cụ, 250.000 token, 600 giây mỗi lượt xử lý. Người dùng chủ động tiếp tục sẽ có thêm một lượt với giới hạn tương ứng, giữ tiến độ và ledger tích lũy. Mỗi lời gọi nhà cung cấp chờ tối đa 120 giây.
- Tài khoản/ngày: 2.000.000 token; hệ thống/ngày: 5.000.000; hệ thống/tháng: 50.000.000. Mặc định tối đa 3 lời gọi đồng thời. Các biến môi trường được ưu tiên nếu đã cấu hình.
- Usage lấy từ nhà cung cấp. Khi chưa rõ usage do lỗi, phần dự trữ vẫn được tính vào hạn mức.
- Mỗi lượt xử lý tự thử lại tối đa một lần nếu phản hồi sai định dạng hoặc lỗi kết nối API tạm thời. Chỉ gửi lại bước sinh phản hồi với cùng ngữ cảnh; mỗi lời gọi được ghi riêng vào ledger và vẫn chịu hạn mức. Không thực hiện lại nghiệp vụ đã lưu, không tự đổi model, không thử lại lỗi quyền, hủy, giới hạn đầu ra hoặc giới hạn dịch vụ. Lỗi còn tiếp diễn giữ checkpoint để tiếp tục.
- `AI_VISION_ENABLED=false` mặc định. Chỉ bật khi model đã được kiểm chứng hỗ trợ ảnh. PDF có thể trích xuất văn bản cục bộ trước khi phân tích.

Sau khi thay cấu hình, khởi động lại backend. Với bản cài đã đặt `OPENAI_MODEL=gemini-3.8-flash`, sửa thành `OPENAI_MODEL=gpt-5.6-luna`; biến môi trường đã đặt sẽ ưu tiên hơn mặc định trong mã. Launcher trong `scripts/dev` giữ nguyên cấu hình môi trường và không ghi đè khóa hoặc model.

## Migration

Migration `202612110001_niaAgent.js` bổ sung trạng thái nhiệm vụ, ledger usage và ghi nhớ; giữ dữ liệu NIA cũ. Sao lưu trước khi migrate. Rollback tự động chỉ được phép trên database QA biệt lập.

Migration `202612140002_product_model_code.js` thêm mã tùy chọn cho sản phẩm cha, không sửa hay chuyển mã biến thể cũ. Thông số sử dụng các bảng `spec_group`/`product_spec` hiện có. Sửa mã và thông số của sản phẩm đã xuất bản tạo cùng một bản sửa chờ duyệt; kiểm tra phiên bản nguồn và giữ ID thông số không đổi.

Migration `202612170003_page_content_changes.js` lưu riêng thay đổi trang cần duyệt. Nội dung website được giữ nguyên đến khi Super Admin duyệt; phiên bản đã cũ không được ghi đè bản mới.

## Phạm vi còn giới hạn

- Import qua NIA chỉ áp dụng các trường đã chọn khi toàn bộ nhóm/model đã ghép với bản ghi hiện có. Lô còn tạo mới cần duyệt trong Import Workspace.
- Super Admin có thể sửa trang đang xuất bản và giữ trạng thái hiển thị. Vai trò khác gửi thay đổi chờ duyệt. Trang chưa xuất bản chỉ được đưa lên website khi có yêu cầu xuất bản rõ ràng và đủ quyền.
- Chưa hỗ trợ chia sẻ ghi nhớ toàn công ty, xóa dữ liệu, cấp quyền hoặc gửi email qua NIA.
- Đã thử APIVN với câu giao việc thông thường và nguồn công việc thật. Các ảnh thiếu model tương ứng trong danh mục vẫn chưa thể tự hoàn tất; cần hỏi đúng thông tin còn thiếu. Chưa nghiệm thu độ chính xác suy luận kỹ thuật hoặc vision. Kiểm thử tự động không thay thế đánh giá model thật.

Tham khảo: [APIVN](https://apivn.vn/tai-lieu/goi-api/), [Responses function calling](https://developers.openai.com/api/docs/guides/function-calling), [Structured outputs](https://developers.openai.com/api/docs/guides/structured-outputs).

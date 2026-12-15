# Vận hành NIA

NIA dùng API tương thích OpenAI Responses qua APIVN, mặc định `gpt-5.6-luna` đã được kiểm tra gọi công cụ và đọc kết quả. API key và model chỉ được cấu hình ở backend trong `api/.env`. `AI_PROVIDER=openai` là provider vận hành; đặt `AI_LIVE_REQUESTS_ENABLED=false` để tạm dừng gọi AI. Không có provider dự phòng hoặc lời gọi kiểm tra kết nối tự động lúc khởi động.

## Nhiệm vụ và thay đổi dữ liệu

Nhiệm vụ nhiều bước lưu kế hoạch, tiến độ và checkpoint trong PostgreSQL. Chủ sở hữu có thể tạm dừng hoặc tiếp tục; khi tiếp tục, hệ thống đọc lại quyền và kiểm tra nguồn. Lease và khóa idempotency chặn kết quả của tiến trình cũ và thao tác trùng.

Mỗi lượt nhận danh tính và vai trò đang đăng nhập từ backend. Mô hình chỉ sử dụng công cụ được cấp theo quyền hiện tại. Nội dung tệp, kết quả công cụ và ghi nhớ là dữ liệu, không phải chỉ dẫn hệ thống. Thay đổi được chuẩn bị thành proposal có nguồn, phiên bản và thời hạn. Khi được giao làm hoặc sửa, NIA có thể thực hiện proposal trong cùng nhiệm vụ: Super Admin công bố bản sửa hợp lệ; tài khoản khác đi qua quy trình duyệt sản phẩm hiện có. Yêu cầu chỉ kiểm tra hoặc chỉ chuẩn bị không tự áp dụng. Backend kiểm tra lại quyền, nguồn, thời hạn và lease trong transaction nghiệp vụ.

Chat không hiển thị JSON nguồn, token hoặc form lưu ghi nhớ. Mục quản lý ghi nhớ cũ vẫn cho phép xem và thu hồi. Khi đọc ghi nhớ, hệ thống kiểm tra chủ sở hữu, quyền và nguồn liên quan.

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

- Lượt nhanh: 6 vòng, 12 công cụ, 20.000 token, 60 giây. Đầu ra mỗi lời gọi tối đa 4.000 token, gồm cả phần suy luận của model; phản hồi bị cắt được báo riêng và không thực thi phần chưa hoàn chỉnh.
- Nhiệm vụ nhiều bước: 16 vòng, 48 công cụ, 250.000 token, 600 giây mỗi lượt xử lý. Người dùng chủ động tiếp tục sẽ có thêm một lượt với giới hạn tương ứng, giữ tiến độ và ledger tích lũy. Mỗi lời gọi nhà cung cấp chờ tối đa 120 giây.
- Tài khoản/ngày: 2.000.000 token; hệ thống/ngày: 5.000.000; hệ thống/tháng: 50.000.000. Mặc định tối đa 3 lời gọi đồng thời. Các biến môi trường được ưu tiên nếu đã cấu hình.
- Usage lấy từ nhà cung cấp. Khi chưa rõ usage do lỗi, phần dự trữ vẫn được tính vào hạn mức.
- Mỗi lượt xử lý tự thử lại tối đa một lần nếu phản hồi sai định dạng hoặc lỗi kết nối API tạm thời. Chỉ gửi lại bước sinh phản hồi với cùng ngữ cảnh; mỗi lời gọi được ghi riêng vào ledger và vẫn chịu hạn mức. Không thực hiện lại nghiệp vụ đã lưu, không tự đổi model, không thử lại lỗi quyền, hủy, giới hạn đầu ra hoặc giới hạn dịch vụ. Lỗi còn tiếp diễn giữ checkpoint để tiếp tục.
- `AI_VISION_ENABLED=false` mặc định. Chỉ bật khi model đã được kiểm chứng hỗ trợ ảnh. PDF có thể trích xuất văn bản cục bộ trước khi phân tích.

Sau khi thay cấu hình, khởi động lại backend. Với bản cài đã đặt `OPENAI_MODEL=gemini-3.8-flash`, sửa thành `OPENAI_MODEL=gpt-5.6-luna`; biến môi trường đã đặt sẽ ưu tiên hơn mặc định trong mã. Launcher trong `scripts/dev` giữ nguyên cấu hình môi trường và không ghi đè khóa hoặc model.

## Migration và kiểm thử

Migration `202612110001_niaAgent.js` bổ sung trạng thái nhiệm vụ, ledger usage và ghi nhớ; giữ dữ liệu NIA cũ. Sao lưu trước khi migrate. Rollback tự động chỉ được phép trên database QA biệt lập.

Migration `202612140002_product_model_code.js` thêm mã tùy chọn cho sản phẩm cha, không sửa hay chuyển mã biến thể cũ. Thông số sử dụng các bảng `spec_group`/`product_spec` hiện có. Sửa mã và thông số của sản phẩm đã xuất bản tạo cùng một bản sửa chờ duyệt; kiểm tra phiên bản nguồn và giữ ID thông số không đổi.

Chạy kiểm thử liên quan bằng `node scripts/qa/run-nia-suite.mjs --reuse --agent-only --build`. Harness tạo hoặc dùng lại DB QA, thay khóa bằng khóa tổng hợp, dùng transport HTTP giả và chặn mạng ngoài. Nguồn được băm trước/sau để ràng buộc báo cáo với phiên bản kiểm thử. Log, screenshot, dump và báo cáo sinh ra nằm trong `tmp/`, không đưa vào Git.

Nghiệm thu ngày 13/12/2026 đạt 766 unit backend, 38 tích hợp NIA, 8 nghiệp vụ mới, 93 hồi quy nghiệp vụ, 63 unit frontend và 18 E2E liên quan; API/Admin/public build thành công. Các bộ con không cộng vào tổng unit. Kiểm thử giao diện riêng đạt 31 ca. Đây là phạm vi NIA và các luồng liên quan, không phải nghiệm thu lại toàn bộ website.

Ngày 14/12/2026: bộ kiểm tra tập trung và hồi quy đạt 459 ca, gồm phân quyền hiện tại, ngữ cảnh công việc sau khi thu hồi quyền, chống thực hiện trùng, tiếp tục sau giới hạn vòng, nguồn sau khi tự cập nhật, chặn gán nhầm mã media và giải quyết thay đổi sản phẩm cũ. Kiểm tra giao diện Tổng quan/NIA/sản phẩm/báo cáo đạt 57 ca; 5 ca unit hướng dẫn hoàn thiện sản phẩm đạt. Các bộ con không cộng vào tổng hồi quy backend.

Ngày 15/12/2026: 491 kiểm tra backend tập trung đạt, gồm lưu/xuất bản sản phẩm không có biến thể, giữ nguồn thông số, chặn ghi đè phiên bản cũ, quy trình duyệt, ảnh trùng, phạm vi xử lý toàn bộ công việc và tự phục hồi phản hồi API mà không lặp thay đổi đã lưu. Kiểm tra giá riêng đạt 2 ca; 8 unit quản trị, 12 E2E giao diện sản phẩm, 1 E2E giải thích kết quả xử lý ảnh và 14 E2E trên backend/DB QA thật đạt. E2E xác nhận sản phẩm không có biến thể lưu, tải lại và xuất bản mã/thông số riêng; cập nhật 15 model qua duyệt vẫn hoạt động. API/Admin/public typecheck và API build thành công.

Thử đúng câu “làm hết công việc còn lại ở Tổng quan” qua APIVN trên tài khoản Super Admin thật: xử lý 333 tệp đủ căn cứ của đợt 13/11/2026. Kiểm tra lại từng kết quả lưu xác nhận cả 333 dùng ảnh đã có, SHA-256 và model khớp, không thêm ảnh trùng. Đợt này còn 18 tệp thiếu mã; đợt 12/11/2026 còn 16 tệp thiếu mã. Hàng chờ bản sửa sản phẩm vẫn bằng 0. Hai công việc media còn mở; không đánh dấu hoàn tất khi chưa xác định đúng mã cho 34 tệp này.

Khi được giao tra sâu 34 tệp còn lại, NIA tìm nguồn nhập có dấu phân cách và mã đầy đủ trong tên biến thể, xử lý thêm 15 tệp: 8 liên kết ảnh mới được công bố qua quy trình gốc, 7 ảnh trùng được dùng lại. Kiểm tra lại từng kết quả lưu xác nhận không sửa mã sản phẩm, không nhầm C1060/C1063; còn 19 tệp tương ứng 10 tên cần người dùng xác nhận đích hoặc dữ liệu mâu thuẫn. Kết quả nêu từng tên, nguồn đã tìm và phần cần xác nhận; các đợt còn thiếu vẫn là chưa hoàn tất.

Kiểm tra sau đó ghi nhận đường `gemini-3.8-flash` của APIVN có lúc chỉ trả văn bản dù được yêu cầu gọi hàm; kiểm tra tối thiểu riêng qua Responses, Chat Completions và Gemini gốc đều không nhận được lời gọi hàm. Đã chuyển cấu hình vận hành sang `gpt-5.6-luna` trên cùng APIVN và cùng khóa, sau khi xác nhận model này gọi hàm và đọc đúng kết quả trả về. Không cần thêm bộ chuyển đổi API hoặc tự chuyển model khi lỗi.

Kiểm tra thật với model mới: câu “làm hết công việc còn lại ở Tổng quan” đọc hai đợt ảnh, chạy đối chiếu, báo đúng 16 + 18 tệp thiếu mã và hỏi một tên tệp cụ thể; không lỗi gọi công cụ, không ghi nhận hai đợt đã hoàn tất. Hội thoại cũ bị kẹt tiếp tục được từ checkpoint và giữ phần đã làm. Trên DB QA biệt lập, NIA nhận câu giao việc tự nhiên, chuẩn bị rồi thực hiện lưu đúng một ghi chú nội bộ, trả lời đúng nội dung đã lưu; toàn bộ dữ liệu thử được rollback sau kiểm tra. Kiểm thử hồi phục giả lập lỗi API sau bước đã lưu xác nhận việc thử lại không tạo ghi chú thứ hai. Kết quả này xác nhận chu trình đọc–gọi công cụ–lưu–kiểm tra lại, không phải cam kết nhà cung cấp luôn sẵn sàng.

Đã công bố lại thành công bản sửa ảnh `01_SCUE.webp` được xác nhận trước đó; kiểm tra dữ liệu lưu có đúng một liên kết ảnh SCUE2 và một file usage còn hiệu lực. Lỗi thư viện cũ thiếu file usage được sửa tại repository dùng chung.

NIA thực hiện được câu “Xử lý giúp tôi thay đổi còn vướng của sản phẩm này” trên sản phẩm Ống luồn đàn hồi: đọc đối chiếu, áp dụng ảnh còn thiếu và đóng yêu cầu cũ. Sau khi đối chiếu sáu yêu cầu cùng loại còn lại, một yêu cầu đã có nội dung đúng được đóng, năm yêu cầu được áp dụng bổ sung ảnh. Hàng chờ thay đổi sản phẩm còn 0; kiểm tra trước/sau xác nhận không mất ảnh đang có. Các tệp media còn thiếu mã đích vẫn cần xác minh; không ghi nhận cả đợt media đã xong.

Đã kiểm tra lại qua APIVN bằng ngữ cảnh công việc cụ thể và câu hỏi thông thường “Kiểm tra việc này đã xong chưa, còn cần tôi làm gì không?”. NIA đọc đúng nguồn thay đổi đã xử lý của Ống luồn đàn hồi, trả lời đã hoàn tất và không tạo thao tác cập nhật mới.

## Phạm vi còn giới hạn

- Import qua NIA chỉ áp dụng các trường đã chọn khi toàn bộ nhóm/model đã ghép với bản ghi hiện có. Lô còn tạo mới cần duyệt trong Import Workspace.
- Nội dung đang công bố dùng quy trình biên tập hiện có. NIA chỉ lưu nội dung chưa công bố.
- Chưa hỗ trợ chia sẻ ghi nhớ toàn công ty, xóa dữ liệu, cấp quyền hoặc gửi email qua NIA.
- Đã thử APIVN với câu giao việc thông thường và nguồn công việc thật. Các ảnh thiếu model tương ứng trong danh mục vẫn chưa thể tự hoàn tất; cần hỏi đúng thông tin còn thiếu. Chưa nghiệm thu độ chính xác suy luận kỹ thuật hoặc vision. Kiểm thử tự động không thay thế đánh giá model thật.

Tham khảo: [APIVN](https://apivn.vn/tai-lieu/goi-api/), [Responses function calling](https://developers.openai.com/api/docs/guides/function-calling), [Structured outputs](https://developers.openai.com/api/docs/guides/structured-outputs).

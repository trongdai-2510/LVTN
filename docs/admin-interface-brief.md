# Giao diện Tổng quan và NIA

Mục tiêu: nhân viên hoàn thành việc bằng tên và nội dung quen thuộc, không cần biết công cụ API, UUID hoặc cấu trúc dữ liệu.

## NIA

- Một vùng trò chuyện và một ô nhập. Không đặt biểu mẫu nghiệp vụ, tiến trình kỹ thuật hay bộ chọn công cụ ngay trên màn chính.
- Lịch sử ở thanh bên trên máy tính; mở riêng trên điện thoại và khung chat nhanh.
- Tra cứu và cập nhật mở khi người dùng chọn. Dữ liệu được tìm/chọn theo tên hoặc mã sản phẩm, không nhập ID nội bộ.
- Menu “Công cụ” gom tra cứu, cập nhật và thư viện tệp. Nút “Ảnh/PDF” nằm cạnh ô soạn khi có đủ quyền media; lối mở toàn màn hình ở ngay tiêu đề khung nhỏ.
- Kết quả ưu tiên câu trả lời. Nguồn tham khảo mở theo nhu cầu, tên và trạng thái được diễn đạt bằng tiếng Việt.
- Xem trước thay đổi luôn nêu mục đích, mục được sửa, trước/sau và cảnh báo nghiệp vụ. Chỉ ghi sau xác nhận; giữ idempotency và kiểm tra quyền hiện hữu.
- Khung chat nhanh và trang đầy đủ dùng cùng luồng thao tác. Bản nháp đang soạn lưu trong phiên trình duyệt, theo tài khoản, để giữ khi chuyển giữa hai giao diện. Quay lại cuộc trò chuyện trong cùng khung giữ bản nháp riêng của cuộc đó.
- Khung chat nhanh chỉ có một hàng tiêu đề; mở lại cuộn đến câu trả lời mới nhất và cập nhật trạng thái cấu hình AI. Robot chỉ hiện ở đầu khung hoặc màn chào, không lặp trong mỗi câu trả lời.
- Robot nổi dùng chuyển động Songbot hiện có, phản ứng khi rê chuột hoặc nhận focus. Nhãn NIA nằm riêng dưới robot với khoảng hở, không đè vào bóng. Dừng hoạt ảnh khi khung đã mở hoặc người dùng chọn giảm chuyển động; kiểm tra thêm hai khung hình thực tế khác nhau.
- Sau khi gửi lại thành công cùng câu hỏi, các lần lỗi trước được thu gọn. Yêu cầu vẫn lỗi tiếp tục hiển thị cảnh báo; lịch sử backend được giữ nguyên.
- Khi gửi, ô nhập trống ngay và vẫn soạn được câu tiếp theo. Lỗi mạng/workflow khôi phục câu cũ nếu chưa có bản nháp mới; nút gửi lại giữ nguyên câu và nguồn ban đầu. Không ghi đè nội dung đang soạn. Hồi quy giữ phản hồi HTTP để kiểm tra cả khung nhỏ và trang đầy đủ.
- Cuộn theo nội dung mới khi đang ở cuối; đang đọc phía trên thì giữ vị trí, có nút về tin mới nhất. Gợi ý câu hoàn chỉnh có thể chạy bằng một lần bấm khi ô soạn trống.
- “Hỏi NIA” ở lượt ảnh truyền đúng ngữ cảnh `media_batch`, gồm cả khi mở toàn màn hình. Backend đọc lại qua công cụ và quyền nguồn hiện hữu; mở chat không tự tạo job phân tích.
- Câu trả lời ưu tiên tiếng Việt ngắn, trực tiếp. `operations_overview` đọc đúng phạm vi quyền/trách nhiệm của Tổng quan, tối đa ba việc cần chú ý và lối mở xử lý. Không cộng bốn góc nhìn giao nhau thành tổng và không coi danh sách ưu tiên trống là hết việc.

## Tổng quan

- Mặc định kết hợp số liệu và công việc: bốn số liệu trong một dải phẳng, việc ưu tiên và hàng chờ ở cột chính, biểu đồ nhỏ và nội dung ở cột phụ. Hiển thị theo quyền.
- Ghi rõ kỳ trên lượt xem và “Hiện tại”/“Chờ tiếp nhận” trên số liệu hàng chờ. Bộ chọn nhanh có 20 ngày gần nhất và ghi rõ tháng/năm đang chọn; giữ đúng kỳ khi chuyển từ báo cáo chi tiết.
- Báo cáo chi tiết vẫn được mở theo nhu cầu. Không xóa chức năng nghiệp vụ hoặc thay đổi định nghĩa số liệu.
- Bốn góc nhìn công việc nằm trên một hàng, ngay trên danh sách cần xử lý. Ba việc ưu tiên nhìn thấy trong màn hình cao 674 px. Hàng chờ trống được thu gọn; tệp và việc cần chú ý vẫn hiển thị. Trên điện thoại các khối xếp thành một cột.

## Ảnh và tài liệu

- Chọn hoặc thả tệp để tải ngay, giữ lựa chọn cả thư mục. Chỉ tạo lượt sau khi có tệp tải thành công. Giữ liên kết với lô Excel và khả năng mở lượt đang làm khi lịch sử tạm lỗi.
- Một vùng xử lý có danh sách lọc, ảnh xem trước, sản phẩm đích và nút gán. Điện thoại chọn tệp qua danh sách thả xuống để bớt cuộn. Gợi ý một sản phẩm không lặp lại cùng tên ở nhiều khối; giữ bằng chứng và cảnh báo mã xung đột.
- “Gán tệp này” lưu xác nhận rồi áp dụng đúng tệp. Super Admin có quyền dùng “Gán và công bố ảnh”, tiếp tục qua quyết định công bố hiện hữu. PDF giữ trạng thái riêng tư. Không tự chạy AI khi tải tệp.
- Những tệp đã xác nhận từ luồng cũ có nút gán chung. Endpoint áp dụng nhận `item_ids` tùy chọn, kiểm tra phạm vi, quyền và nguồn trước khi ghi; không đụng tệp khác. Bản sửa chưa công bố hoặc nguồn đã đổi luôn giữ lối mở xử lý, không báo đã công bố khi thất bại.
- Tiến trình AI hiện tên tệp và thao tác dừng/thử lại. Kết quả cũ mở theo nhu cầu, không đưa mã job hay số lần chạy lên luồng chính. Đọc trạng thái lỗi vẫn có thể phục hồi và tiếp tục polling.
- Danh sách tệp có ảnh thu nhỏ, trước/tiếp và tự chuyển sau khi gán thành công. Tìm sản phẩm khi gõ; đổi đích thay đích cũ, gán nhiều đích chỉ khi chọn rõ “Gán thêm sản phẩm khác”. Các tùy chọn ít dùng mở theo nhu cầu.
- Chọn tối đa 50 ảnh có một gợi ý, xem trước từng ảnh/model rồi xác nhận gán. Bỏ qua gợi ý mơ hồ, xung đột nội dung và ảnh AI đang đọc. Kiểm tra lại gợi ý trước khi ghi; mỗi ảnh xác nhận/gán/công bố tuần tự để nhiều ảnh của một sản phẩm không dùng nguồn công bố cũ. Có thể dừng sau ảnh hiện tại; hiển thị kết quả từng ảnh.
- Phóng to ảnh và mở PDF bằng blob đọc có xác thực, kiểm tra MIME; thu hồi URL khi đóng. CSP chỉ thêm `blob:` cho khung xem. Danh sách job đang chạy thu gọn theo tiến trình để không đẩy vùng gán ảnh khỏi màn hình.
- Ảnh thu nhỏ chỉ tải khi gần vùng nhìn thấy, cả trong danh sách và bản xem trước gán nhiều ảnh. Hồi quy với 150 tệp kiểm tra số lượt tải ban đầu và việc tải tiếp khi cuộn.

## Kiểm tra chấp nhận

- Bắt đầu trò chuyện, tra cứu nguồn, chọn liên hệ bằng tên, soạn ghi chú, xem trước, xác nhận lưu.
- Có lỗi mạng vẫn giữ nội dung; quyền thay đổi phải loại bỏ dữ liệu/thao tác không còn được phép.
- Bàn phím, màn nhỏ, nội dung dài, trạng thái trống và chế độ giảm chuyển động đều dùng được.
- Kiểm thử tự động dùng nguồn mô phỏng, không gửi yêu cầu AI ra ngoài. Kiểm tra kết nối thật riêng bằng lời chào, tra cứu đọc sản phẩm và công việc ưu tiên, không ghi dữ liệu nghiệp vụ.

Đã bỏ khỏi luồng thông thường: ô nhập ID, tên công cụ nội bộ, trạng thái tiếng Anh, JSON đọc nguồn và nhiều khối thao tác mở đồng thời. Dữ liệu gốc ít gặp vẫn có lối xem trong chi tiết nguồn. Giữ các endpoint và quy tắc xác nhận ghi hiện hữu.

## Kết nối AI

- Cấu hình được đọc ở backend từ `api/.env`, không đưa khóa vào trình duyệt hoặc Git. Khởi động lại tiến trình API để nhận thay đổi; không dùng tiến trình còn giữ cờ mock từ QA làm API chính.
- APIVN dùng địa chỉ và giao thức đã cấu hình theo [tài liệu nhà cung cấp](https://apivn.vn/tai-lieu/goi-api/). Chỉ dẫn chính sách và hợp đồng JSON nằm trong system message của input để không phụ thuộc việc relay có xử lý trường `instructions` hay không. Parser vẫn từ chối phản hồi sai cấu trúc.
- Công cụ tìm kiếm chỉ yêu cầu từ khóa và giới hạn, không yêu cầu mô hình tự điền UUID. Kết quả tìm sản phẩm/model chỉ chứa danh tính, trạng thái và thông tin khớp; mô tả dài và thuộc tính được đọc bằng công cụ chi tiết khi cần. Giữ kiểm tra quyền, nguồn, fingerprint và hạn mức hiện có.
- Đã kiểm tra lời chào và tìm model S18CC31RJ5E qua NIA với API thật. Đây là kiểm tra đọc, không xác nhận thay đổi dữ liệu nghiệp vụ.
- Kiểm tra công việc ưu tiên ngày 06/12/2026: nguồn trả đúng số việc và ba đợt tài liệu như Tổng quan; AI trả lời thành công sau một lần timeout. Không tự retry hoặc chuyển sang mock khi nhà cung cấp chậm.

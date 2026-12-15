# So sánh và gợi ý sản phẩm

Cập nhật ngày 15/12/2026.

## So sánh cùng danh mục

Danh sách có tối đa ba lựa chọn. Phạm vi là **danh mục chính đang hiển thị trên website**: dùng danh mục cha của nhóm sản phẩm, hoặc chính danh mục nếu không có cha. Ví dụ DÂY ĐIỆN và CÁP ĐIỆN đều thuộc DÂY DẪN nên so sánh được; DÂY DẪN không ghép với ĐÈN LED hay ỐNG. Không so tên hoặc thương hiệu để suy ra quan hệ danh mục.

API trả `comparison_category_id`/`comparison_category_name` cho danh mục chính, đồng thời giữ `category_id`/`category_name` của danh mục con. UI tìm trong danh mục chính đó, cho phép các danh mục con cùng cha. API kiểm tra lần nữa; khác nhóm chính trả HTTP 409 `COMPARISON_CATEGORY_MISMATCH`. Thêm/thay chỉ ghi nhận sau khi API xác nhận; lỗi giữ lựa chọn cũ. Khi đang kiểm tra, bảng khóa thao tác dùng dữ liệu cũ.

Khóa chống trùng là `scope:id`, không phải mã hiển thị. Trước khi chọn model, UI kiểm tra hồ sơ trả về đúng ID sản phẩm và model thuộc chính sản phẩm đó. Sản phẩm có 0/1 model được thêm ngay với trạng thái đang xử lý trên nút; chỉ nhiều model mới mở hộp chọn. Thông báo cũ được xóa ở đầu thao tác mới; lỗi không đi kèm thông báo thành công cũ. Đóng hộp chọn sẽ hủy lần thêm còn đang chờ, không ghi nhận phản hồi đến muộn.

Thông báo thao tác dùng popup chung `NotificationPopup`: icon, nội dung chính và nút xử lý; không có đoạn hướng dẫn phụ. Liên hệ và báo giá dùng cùng giao diện thành công/lỗi. Khi đang ở một hộp thoại (tìm sản phẩm hoặc báo giá), nội dung được thay ngay trong hộp thoại đó để tránh chồng popup. Lỗi gửi báo giá giữ nguyên bản nháp; đóng thông báo trả về form để thử lại.

## 1. Dữ liệu lấy từ đâu?

Nguồn là catalog Song Thanh: nhóm sản phẩm/model công khai, thông số nhóm (`product_spec`), thông số model (`variant_spec`) và thuộc tính model (`variant_attribute`). Thông số hiển thị hoặc thông số nổi bật không tự trở thành bằng chứng đã xác minh.

Thông số phải qua xác minh trong `technical_spec_review`, còn hiệu lực, không mâu thuẫn và đúng phạm vi model. Từ điển alias đã duyệt hỗ trợ chuẩn hóa tên thông số; không suy thông số từ tên/mã model. Nhãn/nội dung riêng tư bị loại khỏi bằng chứng công khai.

Câu hỏi, đơn vị, điều kiện bắt buộc và ưu tiên lấy từ cấu hình lựa chọn theo danh mục trong Admin. Cấu hình phải được công bố để dùng chế độ hướng dẫn.

## 2. Lấy và đối chiếu bằng cách nào?

1. Khách chọn danh mục/mục đích và trả lời câu hỏi áp dụng cho ngữ cảnh đó. Câu hỏi có hướng dẫn, chỉ rõ bắt buộc, ưu tiên hay thông tin bổ sung.
2. API chuyển câu trả lời thành điều kiện số, khoảng, enum hoặc boolean, giữ ý nghĩa tối thiểu/tối đa, đơn vị và ngữ cảnh như điện áp AC/DC. Chưa biết thì để trống, không ép thành 0.
3. API đọc từng model công khai trong phạm vi danh mục, chuẩn hóa nguồn, kiểm tra hiệu lực và đối chiếu từng điều kiện. Không ghép thông số nhiều model thành một model phù hợp.
4. Mỗi điều kiện trả yêu cầu, dữ liệu thực tế, trạng thái, lý do và nguồn. Thiếu/cũ/mâu thuẫn hoặc chỉ giao một phần khoảng yêu cầu được giữ là “Cần kiểm tra thêm”.

Ba nhóm kết quả: đạt điều kiện bắt buộc đã kiểm tra, cần kiểm tra thêm, không đạt. Điều kiện bắt buộc được xác minh không đạt khiến model không đạt; thiếu bằng chứng không được coi là đạt. API có giới hạn truy vấn/bằng chứng; kết quả không cam kết đã tìm hết mọi thiết bị phù hợp trên thị trường.

## 3. Làm sao gần yêu cầu khách nhất?

Thứ tự trước hết là **đạt → cần kiểm tra → không đạt**. Trong cùng nhóm, ưu tiên ít điều kiện bắt buộc không đạt hơn, nhiều ưu tiên đáp ứng hơn, ít ưu tiên không đạt hơn, rồi nhiều điều kiện bắt buộc đã xác minh đạt hơn. ID giữ thứ tự ổn định khi hòa. Ưu tiên không được nâng model vi phạm điều kiện bắt buộc lên nhóm đạt; không tự nới điều kiện hoặc tạo phần trăm chính xác.

Độ phù hợp thực tế phụ thuộc câu hỏi đúng nhu cầu mua, phân biệt bắt buộc/ưu tiên, xác minh đúng model và cập nhật khi nguồn đổi. UI cho khách xem yêu cầu → dữ liệu → lý do để biết phần nào cần tư vấn. Kết quả chỉ áp dụng cho điều kiện đã nhập và có bằng chứng kiểm tra.

## Trạng thái dữ liệu hiện tại

Kiểm tra DB local chỉ đọc ngày 15/12/2026 ghi nhận **0 cấu hình `selection_category_config` và 0 bản ghi `technical_spec_review`**. Catalog có sản phẩm nhưng chưa đủ nền dữ liệu để kết luận gợi ý kỹ thuật đáng tin. Danh mục chưa có bộ quy tắc công bố chỉ ở chế độ tra cứu catalog; UI thông báo rõ điều này.

Không tự tạo quy tắc kỹ thuật hoặc xác minh hàng loạt thay người có chuyên môn. Dữ liệu mới được đọc lại khi tra cứu; để model mới có thể đạt trong chế độ hướng dẫn, model phải công khai và thông số phải được xác minh theo quy trình hiện có.

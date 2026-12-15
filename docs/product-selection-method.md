# So sánh và gợi ý sản phẩm

Cập nhật ngày 15/12/2026.

## So sánh cùng danh mục

Danh sách có tối đa ba lựa chọn. Danh mục của lựa chọn đầu tiên xác định phạm vi; mọi lựa chọn sau phải có đúng `category_id` đó. Cùng danh mục cha hoặc cùng thương hiệu không đủ. Model dùng danh mục của nhóm sản phẩm chứa nó.

UI tìm trong danh mục đang so sánh và lọc lại đúng ID (catalog có thể trả cả danh mục con). API kiểm tra lần nữa; khác danh mục trả HTTP 409 `COMPARISON_CATEGORY_MISMATCH`. Thêm/thay model chỉ ghi nhận sau khi API xác nhận; lỗi giữ lựa chọn cũ. Danh sách cũ có lẫn loại thiết bị sẽ báo rõ và cho xóa để chọn lại. Khi đang kiểm tra, bảng không cho thao tác bằng dữ liệu cũ.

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

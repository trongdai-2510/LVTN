# Rà soát thuế GTGT cho danh mục Song Thanh

Ngày đối chiếu dữ liệu tại máy là 18/12/2026. Tài liệu này phục vụ rà soát trước khi bán hàng trong nước. Các con số trong cột số nhóm mô tả dữ liệu tại thời điểm kiểm tra.

## Quyết định mức thuế

1. Xác nhận phương pháp tính thuế của đơn vị. Phần mềm đang tính tiền hàng và GTGT theo phương pháp khấu trừ. Nếu đơn vị tính theo tỷ lệ trên doanh thu thì quy tắc giảm cho mặt hàng đủ điều kiện là giảm 20% mức tỷ lệ tính thuế. Không nhập 8% theo cách tính này. Xem [hướng dẫn của cơ quan thuế](https://chinhsachonline.chinhphu.vn/can-cu-ap-muc-giam-thue-gia-tri-gia-tang-81890.htm).
2. Xác định sản phẩm thực bán theo cấu tạo, công dụng, tài liệu kỹ thuật và hồ sơ mua hàng. Tra [Hệ thống ngành sản phẩm Việt Nam theo Quyết định 32/2026/QĐ-TTg](https://chinhphu.vn/?classid=1&docid=218625&pageid=27160) có hiệu lực từ 14/08/2026. Đối chiếu mô tả và mã trong chính phụ lục của văn bản thuế, nhất là khi mã giữa các phiên bản khác nhau. Mã nội bộ trên website không thay thế mã phân loại.
3. Kiểm tra mức thuế gốc. Chỉ xét giảm từ 10% xuống 8% nếu mặt hàng thuộc phạm vi giảm, không bị loại theo Phụ lục I và II của [Nghị định 174/2025/NĐ-CP](https://chinhphu.vn/default.aspx?classid=1&docid=214310&pageid=27160) và đúng thời gian áp dụng. Với hàng chịu 10% thuộc nhóm loại trừ, giữ 10%. Mức 0% không thay cho trường hợp chưa xác định được thuế. [Nghị quyết 204/2025/QH15](https://xaydungchinhsach.chinhphu.vn/toan-van-nghi-quyet-so-204-2025-qh15-ve-giam-thue-gia-tri-gia-tang-119250628082120511.htm) quy định giai đoạn từ 01/07/2025 đến hết 31/12/2026.
4. Ghi mã đối chiếu, mức xác nhận và căn cứ vào bảng rà soát. Nếu phân loại chưa rõ, giữ chế độ chọn trên phiếu và yêu cầu kế toán xác nhận trước khi phát hành. Kiểm tra lại chính sách có hiệu lực khi lập hóa đơn, đặc biệt với báo giá cuối năm.

## Kiểm tra theo nhóm hàng

| Danh mục | Số nhóm | Nội dung cần đối chiếu trước khi gán |
|---|---:|---|
| Dây dẫn | 1.273 | Phân biệt dây, cáp cách điện thành phẩm với dây kim loại nguyên liệu. Kiểm tra riêng cáp mạng và cáp truyền tín hiệu. Hai mức riêng 8% đang có là dữ liệu thử. |
| Thiết bị điện | 1.166 | Tách thiết bị đóng cắt, ổ cắm, máy bơm, máy nước nóng và phụ kiện. Tra model trong hồ sơ hãng nếu tên chỉ có thông số dòng điện. |
| Van công nghiệp | 456 | Đối chiếu riêng van hoàn chỉnh, phụ kiện nối, rắc co, mặt bích và bộ lọc. Vật liệu thân van chưa đủ để xác định mã sản phẩm. |
| Đèn LED | 279 | Phân biệt bộ đèn và linh kiện. Danh mục hiện có cả bộ chuyển nguồn DC. |
| Ống và phụ kiện PVC | 198 | Có cả ống PPR. Kiểm tra vật liệu, phụ kiện ghép kim loại và các bộ bán kèm. |
| Tủ điện | 62 | Phân biệt tủ đã lắp thiết bị, vỏ rỗng, phụ kiện và vật liệu của vỏ. |
| Quạt | 26 | Xác nhận quạt thành phẩm, loại quạt và công dụng. Rà riêng phụ tùng nếu có. |
| Đồng hồ đo | 14 | Tách thiết bị đo lưu lượng hoàn chỉnh với phụ kiện lắp đặt. |

Chất liệu kim loại tự nó chưa đủ để kết luận mức 10%. Xem [ví dụ cơ quan thuế đối chiếu mã hàng với Phụ lục I](https://chinhsachonline.chinhphu.vn/can-cu-xac-dinh-hang-hoa-duoc-giam-thue-gtgt-80618.htm).

## Thực hiện trong quản trị

- Mở **Công việc → Báo cáo và đánh giá → Chính sách kinh doanh → Gán theo danh mục**. Xuất bảng rà soát gồm hai trang Danh mục và Sản phẩm. File dùng để đối chiếu, không tự cập nhật khi chỉnh Excel.
- Gán ngoại lệ đã xác minh trong **Thuế GTGT** theo nhóm sản phẩm trước. Trong **Gán theo danh mục**, lọc danh mục cha, chọn các danh mục con cùng mức, chọn quy định dùng chung còn hạn và xem trước. Kiểm tra cả những lựa chọn đã đánh dấu trước khi đổi bộ lọc.
- Quy định riêng ưu tiên hơn quy định danh mục. Nhóm mới trong danh mục con đã gán tự nhận mức đang hiệu lực. Danh mục con mới tạo phải được xét riêng. Khi cần gỡ, chọn **Bỏ mức theo danh mục**. Kiểm tra lại các báo giá đang mở sau khi đổi mức.
- Super Admin thấy cảnh báo khi quy định còn tối đa 30 ngày. Kiểm tra văn bản mới trước kỳ tiếp theo, tạo quy định mới cho giai đoạn phù hợp và gán lại khi có hiệu lực. Khi không còn mức hợp lệ, hệ thống chặn lập báo giá liên quan.
- Mã đơn bắt đầu bằng **DEMO-** dành cho thử nghiệm. Từ bước chốt, đơn này nằm riêng trong **Chăm sóc và hoa hồng → Đơn thử**, không vào báo cáo hiệu quả chăm sóc hoặc danh sách chi. Yêu cầu ban đầu vẫn lưu trong hồ sơ và lịch sử tiếp nhận. Không dùng tiền tố này cho đơn kinh doanh.

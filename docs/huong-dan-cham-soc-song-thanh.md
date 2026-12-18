# Từ yêu cầu của khách đến phiếu chi tại Song Thanh

Vào **Tổng quan → Việc cần làm → Chăm sóc khách hàng**. Tổng quan chỉ hiện tối đa hai nhóm có việc cần chú ý. Chọn trạng thái trong bộ lọc để xem toàn bộ. Một phiếu vừa quá hẹn vừa chờ khách trả lời có thể có mặt ở nhiều nhóm.

| Khi cần | Mở ở đâu |
| --- | --- |
| Xem chuyện gì vừa xảy ra | **Chuông**. Mở thông báo để vào phiếu. Đánh dấu đã đọc chỉ thay đổi hộp thư. |
| Tìm việc được phân công | **Công việc → Việc của tôi**. Quản lý chọn **Tất cả trong phạm vi** để xem cả nhóm. |
| Đến hẹn, cần gọi lại, chờ chứng từ hoặc cần chi | **Công việc → Chăm sóc và hoa hồng**. Chọn trạng thái rồi tìm theo số điện thoại hoặc mã đơn. |
| Xem vì sao một tháng có doanh số | **Báo cáo và đánh giá → Doanh số duyệt**. Bấm dòng đơn để xem minh chứng và người duyệt. |

## Ai làm việc gì?

| Người dùng | Công việc theo cấu hình mặc định |
| --- | --- |
| Super Admin | Tiếp nhận, phân công, xem các hồ sơ, trả chứng từ hoặc duyệt hoa hồng và xác nhận phiếu chi. |
| Sales Admin | Ghi nhận khách ngoài website, chăm sóc hồ sơ được giao, báo giá, chốt số lượng, nộp chứng từ, theo dõi kết quả của mình. |
| Product Admin, Content Admin, Viewer | Giữ chức năng hiện tại. Các vai trò này không tự nhận quyền xem hồ sơ bán hàng hoặc hoa hồng. |
| Khách hàng | Dùng liên kết riêng để phản hồi báo giá hoặc đánh giá hỗ trợ, không cần tài khoản admin. |

Khi trình bày, mở hai hồ sơ trình duyệt riêng cho Super Admin và Sales Admin. Dùng cửa sổ riêng tư để đóng vai khách. Chỉ dùng khách và chứng từ giả lập khi diễn tập.

## Thiết lập trước khi lập báo giá mới

Super Admin mở **Công việc → Báo cáo và đánh giá → Chính sách kinh doanh**.

1. Trong **Thuế GTGT**, nhập tên nhóm, thuế suất, căn cứ và thời gian hiệu lực đã được kế toán xác nhận. Gắn với nhóm sản phẩm nếu cần. Với vật tư chưa gắn nhóm, chọn mức áp dụng chung còn hiệu lực khi lập báo giá. Hệ thống không tự suy đoán thuế từ tên hàng.
2. Trong **Hoa hồng & giá**, đặt ngưỡng từ 0 đồng, thêm các bậc theo giá trị đơn chưa thuế. Mỗi đơn dùng một tỷ lệ cho toàn bộ giá trị chưa thuế, theo bậc cao nhất đạt được. Chọn giữ tỷ lệ hoặc xét lại bậc khi trả hàng, số ngày chờ chi và mức giảm giá nhân viên được phép áp dụng. Thử giá trị đơn trước khi chọn **Ban hành phiên bản mới**. Kiểm tra ngày áp dụng ở **Lịch sử áp dụng**. Đơn đã chốt giữ phiên bản lúc chốt.
3. Giá công khai trên website là giá tham khảo đã gồm thuế. Mẫu để **Liên hệ** chưa có giá công khai. Khi lập phiếu, đối chiếu giá lúc khách gửi yêu cầu hoặc giá danh mục của dòng thêm mới. Nếu giảm giá, ghi lý do. Vật tư nhập tay ngoài danh mục hoặc giảm vượt hạn mức phải do nhân viên lập và quản lý khác duyệt trước khi gửi. Không thể nhập cao hơn giá công khai tham chiếu.

### Nhập giá và kiểm tra thuế

- Nếu chưa có nhóm thuế hiệu lực, Super Admin chọn **Thiết lập thuế GTGT** ngay trên phiếu. Nhập thuế suất, căn cứ, thời gian áp dụng và phạm vi sản phẩm đã được xác nhận. Nếu còn thiếu chính sách hoa hồng, chọn **Thiết lập hoa hồng**. Nhân viên có thể chọn **Nhập giá nháp** để tính trước. Dữ liệu đang nhập chỉ tồn tại trong tab cho tới khi lưu, cần giữ tab mở. Hệ thống cho lưu khi có đủ chính sách và nhóm thuế hợp lệ.
- Dòng mới chưa có giá dùng **Đơn giá trước thuế**. Nếu giá nhận được đã gồm thuế, chọn **Giá nhập đã gồm thuế** và kiểm tra lại số tiền. Giá tham khảo công khai và báo giá cũ giữ cách tính đã gồm thuế. Khi có một nhóm thuế phù hợp, hệ thống hiện sẵn nhóm đó. Nếu có nhiều nhóm dùng chung, nhân viên phải chọn. Thiếu nhóm phù hợp sẽ chặn lưu.
- Giá trước thuế nhân số lượng ra tiền hàng. Thuế được làm tròn đến đồng trên từng dòng. Với giá đã có thuế, giữ nguyên thành tiền rồi tách tiền hàng và thuế. Hệ thống so giá trên cùng cơ sở đã có thuế. Ví dụ minh họa với thuế suất 8%, 2 × 200.000 đồng và 3 × 250.000 đồng trước thuế cho tiền hàng 1.150.000 đồng, thuế 92.000 đồng, tổng 1.242.000 đồng.
- Hoa hồng tính trên tiền hàng trước thuế. Khi trả từng phần, hệ thống phân bổ lũy kế tiền hàng và tổng đã gồm thuế để khớp số đã chốt. Chẳng hạn 3 món giá 1.005 đồng trước thuế, thuế suất minh họa 8%, tổng 3.256 đồng. Trả từng món lần lượt được 1.085, 1.086 và 1.085 đồng.

## Khi khách gọi lại

- Trong **Khách hàng**, chọn **Tiếp nhận** ở dòng của khách. Từ **Liên hệ**, dùng **Tiếp nhận yêu cầu → Khách có sẵn** và tìm theo số điện thoại, email hoặc tên.
- Nếu khách hỏi tiếp về phiếu cũ, chọn đúng phiếu trong **Tiếp tục phiếu đang xử lý**. Xem người phụ trách và lịch hẹn trước khi ghi tương tác. Nhân viên chỉ thấy các phiếu được giao cho mình. Quản lý xem được cả những phiếu chưa giao.
- Nếu là nhu cầu khác, chọn kênh, nhập **Nhu cầu mới** rồi tạo phiếu. Hồ sơ vẫn giữ lịch sử các lần trước. Các số **liên hệ** và **báo giá** trên danh sách khách mở đúng danh sách theo khách.
- **Thêm vào danh bạ** chỉ lưu thông tin khách. Khi cần giao việc, dùng **Tiếp nhận yêu cầu**.
- Khi có hẹn, chọn **Hoàn tất hẹn** để ghi kết quả, **Đổi lịch** để dời giờ hoặc **Hủy lịch** và ghi lý do. Hoàn tất hẹn vẫn giữ phiếu mở. Chọn **Kết thúc tư vấn**, lập báo giá hoặc ghi nhận không chốt tùy kết quả.

## Chọn đúng luồng

- **Phiếu liên hệ** bắt đầu bằng **Ghi nhận tư vấn** hoặc **Hẹn liên hệ**. Sau khi ghi nhận nhu cầu hoặc hoàn tất hẹn, nhân viên có thể giải quyết tư vấn kèm ảnh hoặc chuyển sang lập báo giá trên cùng phiếu. Khách không tiếp tục thì chọn **Không chốt** và ghi căn cứ. Không cần tạo hồ sơ thứ hai.
- **Yêu cầu báo giá** đã có thông tin về sản phẩm nên đi thẳng đến bước lập giá. Sáu bước gồm tiếp nhận, báo giá, chốt đơn, minh chứng, đối soát và sau bán. Khi đang nhập, chọn **Đổi thao tác** để quay lại danh sách lựa chọn. Mở biểu mẫu chưa ghi nhận kết quả.
- **Hồ sơ cũ** đã đóng tư vấn trước khi áp dụng yêu cầu ảnh vẫn giữ lịch sử. Nếu chưa có ảnh, hệ thống hiển thị cảnh báo trên phiếu. Các hồ sơ này vẫn thuộc số lượt tư vấn đã đóng, không tính doanh số.

## Thử một đơn hàng có điều chỉnh

1. Ở **Liên hệ → Tiếp nhận yêu cầu**, quản lý chọn Zalo hoặc Hotline. Với khách lần đầu, chọn **Khách mới**, nhập số điện thoại, tên và nhu cầu. Nếu khách gửi từ website, mở thẳng hồ sơ ở **Liên hệ** hoặc **Báo giá**. Không nhập trùng. Việc tiếp nhận cuộc gọi và tin nhắn bên ngoài là thao tác thủ công.
2. Chọn **Người phụ trách**. Nhân viên mở chuông, **Công việc → Việc của tôi** hoặc **Chăm sóc và hoa hồng → Mới giao** để vào hồ sơ. Đọc thông báo không làm mất việc. Nhân viên khác không thấy hồ sơ. Nếu nhân viên bán hàng tự nhập khách ngoài website, hệ thống giao cho chính người nhập.
3. Chọn **Hẹn liên hệ**, nhập thời điểm và việc cần làm. Sau cuộc gọi, chọn **Hoàn tất hẹn** và nhập kết quả. Khi có giá, chọn **Lập báo giá**, gõ “đèn” trong ô vật tư, chọn model bằng chuột hoặc phím xuống và Enter, nhập số lượng 4, đơn giá trước thuế, kiểm tra thuế của từng dòng rồi lưu. Nếu cần duyệt giá, đợi quản lý xác nhận. Trong **Gửi báo giá**, chọn **Xem và gửi email** rồi **Xác nhận gửi** hoặc chọn **Sao chép link Zalo** để gửi riêng cho khách.
4. Khách chọn **Cần điều chỉnh** và ghi “Chỉ lấy 2 bộ”. Nhân viên nhận thông báo. Bản này không thể chốt. Chọn **Sửa báo giá**, đổi số lượng thành 2, lưu và gửi liên kết mới. Khách chọn **Đồng ý báo giá**. Liên kết chỉ cho phản hồi một lần trong tối đa 7 ngày, giới hạn theo hiệu lực thuế. Sao chép lại khi còn hạn giữ nguyên địa chỉ và thời hạn. Sửa báo giá tạo phiên bản mới và vô hiệu hóa liên kết cũ.
5. Nhân viên xác nhận số lượng và mã đơn. Nếu khách gọi điện, đề nghị khách xác nhận qua liên kết, tin nhắn Zalo, email hoặc phiếu đặt hàng. Khi chưa có phản hồi trên liên kết, chọn kênh và đính kèm ảnh đặt hàng trong **Chốt đơn**. Hệ thống giữ ảnh đặt hàng riêng với ảnh giao và thu tiền. Từ lúc chốt, hồ sơ khóa người hưởng hoa hồng.
6. Khi đã giao hàng và thu tiền, chính nhân viên phụ trách nộp ảnh JPEG, PNG hoặc WebP tối đa 3 MB. Quản lý mở **Đối soát**. Nếu thiếu chứng từ, chọn **Trả lại** và ghi rõ lý do. Nhân viên nhận thông báo, bổ sung và nộp lại. Lịch sử giữ các lần nộp.
7. Quản lý đối chiếu mã đơn, ảnh, số tiền khách trả, thuế và hoa hồng dự kiến. Hệ thống làm tròn giá trị chưa thuế từng dòng đến đồng rồi cộng lại để tính hoa hồng. Sau khi duyệt, kiểm tra số ngày chờ chi của phiên bản áp dụng trước khi thanh toán.
8. Sau khi thanh toán bên ngoài hệ thống, quản lý chọn **Ghi phiếu chi**, nhập mã phiếu riêng cho đơn và xác nhận số tiền. Đối chiếu lại ở **Công việc → Chăm sóc và hoa hồng → Đã chi** và **Kết quả nhân viên và hoa hồng**. Hệ thống ghi nhận thanh toán, không thực hiện chuyển tiền.

## Các tình huống khác

- **Chỉ tư vấn** áp dụng cho phiếu liên hệ. Chọn **Ghi nhận tư vấn**, ghi kênh và nhu cầu đã xác nhận, hoặc hoàn tất một cuộc hẹn. Chọn **Kết thúc tư vấn**, ghi kết quả và đính kèm ảnh xác nhận. Có thể mời đánh giá. Không có doanh số nên không tính hoa hồng.
- **Không chốt**. Ghi lý do và đính kèm ảnh. Nếu khách đã từ chối qua liên kết, hệ thống giữ phản hồi đó làm căn cứ. Không tính hoa hồng. Khách từ chối trên link vẫn cần nhân viên ghi nhận kết quả cuối cùng.
- **Đánh giá thấp**. Sau khi chốt thành công hoặc giải quyết tư vấn, gửi liên kết đánh giá riêng. Từ 1 đến 3 sao hoặc khách yêu cầu liên hệ lại sẽ mở việc **Cần gọi lại** cho người phụ trách và quản lý. Ghi kết quả cuộc gọi để đóng việc. Đơn đã duyệt không được tính hoa hồng lần thứ hai. Nếu chưa chi, xử lý cuộc gọi trước khi ghi phiếu.
- **Báo cáo**. Chọn nhân viên để lọc hồ sơ và tra đơn cụ thể. Bảng kết quả tính trên các hồ sơ chưa lưu trữ, gồm số đơn duyệt, tư vấn xong, không chốt, điểm trung bình và số lượt đánh giá. Số tiền chưa chi có thể gồm khoản đang chờ gọi lại.

## Chăm sóc sau bán

1. Vào **Công việc → Chăm sóc và hoa hồng → Sau bán**. Đơn đã duyệt chưa được chăm sóc lần đầu và đơn đang hỗ trợ nằm ở đây. Tìm bằng mã đơn hoặc số điện thoại.
2. Mở đơn, chọn **Chăm sóc sau bán**. Chọn loại hỗ trợ, giờ hẹn và ghi việc cụ thể, chẳng hạn “Gọi xác nhận đèn đã lắp và hoạt động ổn định”. Nhân viên chủ động chọn giờ và liên hệ với khách. Nếu đã có lịch, hãy dời lịch trên cùng phiếu.
3. Nếu khách phản hồi thấp trong lúc bảo hành, xử lý cả phản hồi đó trên phiếu đang mở. Chọn **Hoàn tất hỗ trợ**, ghi kết quả. Bảo hành và đổi trả cần ảnh biên bản hoặc thiết bị. Việc ghi nhận hỗ trợ không tự hoàn tiền, sửa giá trị đơn hay thu hồi hoa hồng.
4. Tra lại ở **Đã hỗ trợ sau bán**. Có thể mở đợt hỗ trợ mới trên đơn cũ. Mỗi lần hoàn tất tính một lượt hỗ trợ. Nếu cần điều chỉnh tiền, mở **Đổi trả** trên đơn gốc và theo dõi riêng theo quy trình bên dưới.

## Đổi trả và đối chiếu tiền

1. Nhân viên mở **Đề nghị đổi trả** trên đơn đã duyệt, chọn loại xử lý, dòng hàng, số lượng và đính kèm ảnh. Quản lý xem hồ sơ để từ chối hoặc **Đồng ý nhận kiểm tra**. Chưa giảm doanh số ở bước này.
2. Nhân viên ghi riêng số thực nhận và số chấp nhận, kèm biên bản kiểm tra và minh chứng. Số chấp nhận không vượt số nhận, tổng số xử lý không vượt số đã bán còn được đổi trả. Ghi lý do với phần bị từ chối.
3. Quản lý đối chiếu tiền hàng, thuế, số phải hoàn và hoa hồng trước khi duyệt. Có thể yêu cầu kiểm tra lại. Đổi cùng giá trị chỉ ghi nhận việc đổi và bàn giao. Đổi khác giá trị cần liên kết đơn thay thế đã duyệt của cùng khách. Ghi thông tin và chứng từ hóa đơn điều chỉnh theo yêu cầu trên phiếu.
4. Khi thực tế đã hoàn tiền hoặc đối trừ, ghi mã phiếu và đính kèm chứng từ. Hoàn tất bàn giao hàng đổi và phần từ chối nếu có. Khoản hoa hồng đã chi vẫn giữ nguyên trên phiếu chi. Quản lý đối chiếu riêng phần chênh lệch và ghi chứng từ xử lý. Hệ thống không tự trừ lương.
5. Báo cáo ghi giảm doanh số và hoa hồng vào kỳ duyệt trả. Kiểm tra riêng số chờ hoàn và chênh lệch đã chi. Đơn cũ chưa tách thuế giữ số tiền lịch sử. Không dùng luồng điều chỉnh tài chính mới trên các đơn thiếu chi tiết thuế.

**Ví dụ minh họa**. Một đơn 11.900.000 đồng có 900.000 đồng thuế. Nếu chính sách quy định từ 10 triệu đồng hưởng 3%, dưới 10 triệu hưởng 2%, hoa hồng ban đầu là 330.000 đồng. Khi duyệt trả 2.160.000 đồng gồm 160.000 đồng thuế, giá trị chưa thuế còn 9 triệu đồng. Nếu xét lại bậc, hoa hồng còn 180.000 đồng. Nếu giữ tỷ lệ, hoa hồng còn 270.000 đồng. Chỉ đối chiếu phần đã chi vượt số còn được hưởng.

### Khi đổi sang hàng khác giá

Sau khi mở phiếu đổi, nhân viên lập báo giá mới trên một yêu cầu khác của **cùng hồ sơ khách hàng**. Chốt và duyệt đơn thay thế theo giá đầy đủ. Chứng từ cần thể hiện phần đối trừ và khoản thực thu hoặc hoàn. Khi lập đơn mới, không lấy riêng phần chênh lệch làm đơn giá.

Trên phiếu đổi, quản lý lưu chứng từ điều chỉnh rồi chọn **Đối trừ với đơn thay thế**. Danh sách chỉ hiện đơn chốt từ lúc mở phiếu đổi, đã duyệt, khác giá trị hàng trả, chưa dùng để đối trừ và không có phiếu trả đang xử lý hoặc đã hoàn tất. Nếu chưa thấy đơn vừa duyệt, tải lại phiếu. Đối chiếu số tiền hiển thị với chứng từ, nhập đúng số thực thu thêm hoặc đã hoàn, mã chứng từ và ảnh. Khi kết thúc cần ảnh bàn giao.

| Hàng trả gồm thuế | Đơn thay thế gồm thuế | Xử lý tiền |
|---:|---:|---|
| 1.080.000 đ | 1.620.000 đ | Thu thêm 540.000 đ |
| 1.080.000 đ | 864.000 đ | Hoàn khách 216.000 đ |

Báo cáo và Excel tách số đã hoàn khách, phần đối trừ đơn mới và khoản thu thêm theo ngày ghi nhận thanh toán. Đối trừ chỉ xác nhận thanh toán. Doanh số đã được điều chỉnh khi duyệt hàng trả và ghi nhận khi duyệt đơn mới. Đối soát hoa hồng trên đơn gốc theo chính sách lúc chốt, giữ nguyên phiếu đã chi. Hoa hồng đơn mới theo người phụ trách và phiên bản áp dụng trên chính đơn đó.

## Báo cáo và đánh giá tháng

- **Super Admin** vào **Công việc → Báo cáo và đánh giá**. Chọn tháng, lọc nhân viên hoặc chọn cột trên biểu đồ 6 tháng. Bấm một chỉ số để xem phiếu gốc. Khi xuất Excel, kiểm tra tháng và nhân viên đang chọn.
- **Viết đánh giá** cho nhân viên kinh doanh đang hoạt động. Chấm từ 1 đến 5 cho giao tiếp, giữ cam kết và giải quyết vấn đề. Điểm quản lý là trung bình cộng của ba tiêu chí. Ghi ví dụ thực tế và mục tiêu tiếp theo. Cập nhật đánh giá sẽ lưu phiên bản mới và cần nhân viên xác nhận lại.
- **Nhân viên kinh doanh** mở **Đánh giá chưa đọc** trên Tổng quan hoặc **Công việc → Kết quả của tôi**, đọc nhận xét và chọn **Xác nhận đã đọc**. Nhân viên chỉ được xem kết quả của mình. Ba vai trò quản trị sản phẩm, quản trị nội dung và người xem không được xem báo cáo này.

### Đối chiếu số liệu

Các mốc thời gian dùng giờ Việt Nam. Phiếu tiếp nhận tính theo ngày tạo. Doanh số và hoa hồng phát sinh tính theo ngày duyệt. Tiền đã chi tính theo ngày ghi phiếu chi. Ví dụ, một đơn duyệt tháng 11 và chi tháng 12 có doanh số ở tháng 11 và khoản chi ở tháng 12.

Tỷ lệ chốt bằng số đơn duyệt chia cho tổng số đơn duyệt và phiếu không chốt. Điểm khách hàng tính riêng trên các lượt chấm trong tháng. Khi chưa có lượt chấm, báo cáo để trống điểm. Đúng giờ so sánh lúc ghi nhận kết quả với giờ hẹn cuối cùng. Một phiếu có thể có nhiều lượt hẹn.

Việc đang xử lý, quá hẹn, cần gọi lại và khoản chưa chi phản ánh tình trạng hiện tại dù đang xem tháng cũ. Báo cáo dựa trên phiếu còn trong hệ thống, loại phiếu đã lưu trữ, thư rác và phiếu không hợp lệ. Khi chuyển người phụ trách, số liệu theo người đang nhận phiếu hoặc người hưởng hoa hồng đã được chốt.

### Cơ sở dữ liệu ghi nhận những gì?

| Mốc | Căn cứ kiểm tra | Ảnh hưởng báo cáo |
| --- | --- | --- |
| Lưu báo giá | Bản giá và số lượng trong `request_followup_entry` | Chỉ tính phiếu đã báo giá |
| Chốt đơn | Phản hồi khách hoặc ảnh đặt hàng, mã đơn, số lượng thực chốt và người hưởng trong hồ sơ | Chưa tính doanh số |
| Nộp chứng từ | Người hưởng nộp ảnh. Mỗi ảnh trong `request_followup_proof` gắn với một lần nộp | Chờ quản lý kiểm tra |
| Duyệt | Người duyệt khác người nộp. Lưu mã lần nộp, mã đơn, số tiền, người hưởng, tỷ lệ và số hoa hồng | Tính doanh số đã duyệt và hoa hồng phát sinh một lần |
| Chi | Mã phiếu chi duy nhất, thời điểm và người ghi nhận | Tăng số đã chi, giảm số chưa chi |
| Đánh giá và sau bán | Phản hồi, cuộc hẹn và từng kết quả hỗ trợ trên đơn cũ | Không tăng doanh số hoặc chi lần nữa |

PostgreSQL chỉ nhận một lần duyệt và một lần chi cho mỗi đơn. Hệ thống chặn lưu trữ hoặc xóa phiếu có mã đơn đang xử lý hoặc đã duyệt. Quản lý chịu trách nhiệm đối chiếu nội dung ảnh với chứng từ bên ngoài. Phần mềm không tự xác thực giao dịch ngân hàng, phát hành hóa đơn hoặc kê khai thuế.

## Cấu hình

API cần chạy các migration đến `202612180003_order_item_pricing.js`. Admin dùng `NEXT_PUBLIC_PUBLIC_SITE_URL` trỏ đến website khách có thể truy cập. Địa chỉ localhost chỉ hoạt động trên máy chạy ứng dụng. Người có liên kết có thể thay mặt khách phản hồi, vì vậy chỉ gửi riêng cho người nhận.

### Hộp thư gửi

1. Khi triển khai, cấu hình máy chủ trong API qua `SMTP_HOST`, `SMTP_PORT` và `SMTP_SECURE`. Gmail dùng `smtp.gmail.com`, cổng 587, `SMTP_SECURE=false` với STARTTLS bắt buộc. Tạo `OPERATIONS_MAIL_KEY` một lần bằng `node -p "require('node:crypto').randomBytes(32).toString('base64')"`. Cất khóa ngoài Git và sao lưu riêng. Đổi khóa, máy chủ hoặc cổng thì cần nhập lại mật khẩu ứng dụng.
2. Đặt `OPERATIONS_ADMIN_URL` gồm cả `/admin`. Đặt `OPERATIONS_PUBLIC_URL` trùng tên miền HTTPS của `NEXT_PUBLIC_PUBLIC_SITE_URL`, không kèm đường dẫn. Khi triển khai, thiếu địa chỉ công khai thì hệ thống chặn email có liên kết báo giá hoặc đánh giá. Riêng môi trường phát triển có thể đặt địa chỉ cục bộ có cổng và thử gửi cho chính hộp thư gửi đã lưu. Có thể xem thư mẫu và gửi xác nhận đổi trả.
3. Super Admin mở **Cấu hình website → Email**, nhập tên, email và mật khẩu ứng dụng. **Kiểm tra kết nối** không gửi thư. **Lưu cài đặt** có hiệu lực ngay. Đổi địa chỉ phải nhập mật khẩu mới. Nếu chỉ đổi tên hoặc nơi nhận phản hồi, mật khẩu đã lưu được giữ nguyên. Chọn **Thay mật khẩu** để cập nhật. Địa chỉ nhận phản hồi có thể theo email công ty trên website hoặc theo tài khoản gửi.
4. Chọn mẫu trong **Thư mẫu** rồi bấm **Gửi thử cho tôi**. Chỉ tài khoản gửi đã lưu nhận được thư mẫu. Báo giá và đánh giá mở bản thử, không tạo đơn, không lưu đánh giá. Khi chưa có tên miền công khai, mở trên máy đang chạy website. Mẫu nội bộ mở danh sách công việc sau khi đăng nhập. Thư đổi trả xác nhận kết quả, khách không cần bấm nút. Mỗi lần thử cách nhau ít nhất 30 giây.
5. **Tự gửi thông báo cho nhân viên** gửi cho người còn quyền với liên hệ hoặc báo giá. Tắt và lưu để hủy các thư đang chờ. Chuông trong Admin vẫn hoạt động.
6. **Gửi email ngay trên phiếu khách hàng** giúp quản lý hoặc nhân viên phụ trách gửi từ phiếu có email. Khi gửi báo giá, mời đánh giá hoặc sau khi hoàn tất phiếu đổi trả, chọn **Xem và gửi email**, kiểm tra người nhận và nội dung rồi **Xác nhận gửi**. Mỗi liên kết hoặc phiếu đổi trả chỉ gửi một lần. Thư không kèm thông tin hoa hồng, chứng từ nội bộ hay liên kết quản trị.

Trước lần lưu đầu tiên, API giữ các giá trị SMTP và công tắc nội bộ từ môi trường. Sau đó cấu hình trong Admin được ưu tiên. Lệnh `npm run mail:check` tại thư mục `api` kiểm tra kết nối hiện hành. Thêm `-- nguoinhan@example.com` để gửi thư thử riêng đến địa chỉ được phép. Máy chủ tiếp nhận thư chưa đảm bảo thư đã vào hộp thư đến.

### Khách nhận cả email và tin nhắn Zalo

- Nhân viên chọn **Xem và gửi email** hoặc **Sao chép link Zalo** ngay trên phiếu. Hệ thống tạo liên kết lần đầu và dùng chung cho hai kênh. Thao tác sao chép lại khi còn hạn không tạo thêm sự kiện, không kéo dài hạn và không gửi thêm thư. Với liên kết cũ không khôi phục được, chỉ xác nhận thay thế khi đã thống nhất với khách.
- Ví dụ, khách xem BG-24 trên Gmail rồi chọn **Cần điều chỉnh** từ Zalo. Hệ thống chỉ nhận lần đầu. Khi mở lại cùng bản còn hiệu lực, khách thấy xác nhận đã nhận phản hồi. Nhân viên sửa báo giá và gửi bản mới. Sau khi sửa, chốt hoặc đóng báo giá, bản cũ không còn nhận phản hồi.
- Email liệt kê số lượng, đơn giá có ghi rõ trước thuế hay gồm thuế, thành tiền sau thuế và thuế theo từng mức từ chính phiên bản đã lưu. Giá hiện hành trên website không làm đổi thư đã gửi. Khách chọn **In hoặc lưu PDF** trong trang báo giá trước khi phản hồi. Cấu trúc này tham khảo [Stripe Quotes](https://docs.stripe.com/quotes) và cách đặt tên liên kết của [W3C](https://www.w3.org/WAI/WCAG22/Understanding/link-purpose-in-context.html).
- Hệ thống ghi nhận phản hồi qua biểu mẫu. Tin nhắn tự gõ trên Zalo và thư trả lời trực tiếp cần nhân viên kiểm tra. Xem trước từ hộp thoại xác nhận email là chế độ chỉ xem. Người có liên kết gốc có thể thao tác thay khách nên chỉ gửi riêng cho người nhận.
- Mỗi đường dẫn có hạn dùng. Máy chủ lưu mã băm, kiểm tra trạng thái khi nhận phản hồi và dùng [khóa dòng PostgreSQL](https://www.postgresql.org/docs/current/explicit-locking.html) để tránh ghi đè khi hai thiết bị gửi cùng lúc. Nếu máy chủ thư ngắt kết nối trong lúc gửi, kiểm tra thư đã gửi trước khi thử lại.

### Bảo vệ hộp thư gửi

- Chỉ Super Admin được quản lý hộp thư. Với Gmail, bật xác minh hai bước và tạo [mật khẩu ứng dụng riêng](https://support.google.com/accounts/answer/185833?hl=vi). Thu hồi ngay mật khẩu từng xuất hiện trong chat hoặc ảnh chụp, tạo mật khẩu mới và nhập trực tiếp trong Admin.
- Máy chủ phải dùng lại bí mật để xác thực với SMTP. Vì vậy mật khẩu ứng dụng được mã hóa bằng AES-256-GCM với số ngẫu nhiên mới mỗi lần lưu, ràng buộc với hộp thư, máy chủ và cổng. Khóa 32 byte nằm ngoài cơ sở dữ liệu. API chỉ trả trạng thái đã lưu. Nhật ký chỉ ghi người thao tác, các mục đã thay đổi và trạng thái công tắc. Xem [OWASP về lưu khóa](https://cheatsheetseries.owasp.org/cheatsheets/Cryptographic_Storage_Cheat_Sheet.html) và [dữ liệu cần loại khỏi nhật ký](https://cheatsheetseries.owasp.org/cheatsheets/Logging_Cheat_Sheet.html).
- Bảo vệ cả máy chủ và khóa. Người kiểm soát được máy chủ có thể sử dụng bí mật. Khi đổi khóa phải nhập lại mật khẩu gửi thư. Khóa cũng dùng để tạo lại liên kết còn hạn với HMAC theo loại, hồ sơ, thời hạn và phiên bản báo giá. Nếu đổi khóa, các liên kết đã phát hành vẫn dùng được cho đến khi hết hạn hoặc bị thay thế. Khi triển khai thực tế nên dùng kho bí mật và cân nhắc OAuth 2.0.

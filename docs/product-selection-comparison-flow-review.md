# Rà soát flow lựa chọn và so sánh sản phẩm

Ngày: 13/12/2026. Phạm vi: website công khai, logic API lựa chọn/so sánh, chuyển tiếp sang yêu cầu báo giá.

## Kết luận

Website có sẵn khung lựa chọn và so sánh đúng model, nhưng hành trình chưa giữ được nhu cầu xuyên suốt. Ưu tiên hoàn thiện dữ liệu quy tắc, bảo toàn nhu cầu qua các trang và giúp khách hiểu kết quả trước khi bổ sung tính năng gợi ý mới.

Kiểm tra DB local trong transaction chỉ đọc: `selection_category_config` có **0 dòng**, `selection_config_revision` có **0 dòng**. Theo cơ chế fallback của API, danh mục chưa có cấu hình công bố dùng `mode: basic`, không có bộ câu hỏi kỹ thuật. Đây là trạng thái DB local tại thời điểm kiểm tra, không xác nhận trạng thái máy chủ công khai.

## Flow hiện tại

```mermaid
flowchart TD
  A[Danh mục / danh sách sản phẩm] --> B[Hỗ trợ lựa chọn]
  B --> C[Chọn loại thiết bị]
  C --> D{Có quy tắc công bố?}
  D -->|Chưa có - DB local hiện tại| E[Tra cứu tên hoặc mã trong danh mục]
  D -->|Có cấu hình guided| F[Chọn mục đích và trả lời câu hỏi]
  E --> G[Danh sách model]
  F --> H[Đạt / cần kiểm tra / không đạt]
  H --> G
  G --> I[Thêm model vào so sánh]
  A --> J[Chi tiết sản phẩm / chọn model]
  J --> I
  I --> K[Bảng tối đa 3 lựa chọn]
  K --> L[Khác biệt / nguồn / thay model]
  L --> M[Báo giá theo model]
  G --> N[Báo giá kèm nhu cầu đã nhập]
```

Điểm đang làm tốt:

- Lựa chọn model cụ thể khi nhóm có nhiều model; không ghép thông số của nhiều model thành một kết quả.
- So sánh tối đa ba lựa chọn, giữ danh sách trong phiên và cho thêm/thay/xóa.
- Có lọc khác biệt, tìm thông số, xem giá trị nguồn và cảnh báo khác danh mục.
- Logic lựa chọn phân biệt dữ liệu đã xác minh, dữ liệu thiếu, cũ và mâu thuẫn; không tự coi thiếu dữ liệu là đạt.
- Báo giá trực tiếp từ kết quả lựa chọn đã có nhu cầu theo từng mặt hàng và bước khách xác nhận.

## Phát hiện và đề xuất theo ưu tiên

### 1. P1 — Chưa có dữ liệu để vận hành gợi ý theo nhu cầu

**Bằng chứng:** số đếm DB ở trên; `api/src/modules/product-selection/selectionConfig.service.ts:78` trả hồ sơ basic khi không có quy tắc công bố. `SelectionPage.tsx:423` vẫn dùng tiêu đề “Chọn thiết bị theo nhu cầu”; mô tả giới hạn basic nằm trong phần “Thông tin đối chiếu” ở kết quả.

**Ảnh hưởng:** khách có thể kỳ vọng được tư vấn theo điều kiện sử dụng nhưng chỉ nhận danh sách catalog.

**Đề xuất:** khi basic, nói rõ ngay đầu trang “Tra cứu thiết bị trong danh mục”; cho khách tìm mã hoặc gửi nhu cầu tư vấn. Với danh mục trọng điểm, cấu hình câu hỏi, phân biệt điều kiện bắt buộc và ưu tiên, xác minh nguồn trên từng model rồi duyệt/công bố. Bật hướng dẫn từng danh mục khi dữ liệu đủ dùng.

### 2. P1 — Nhu cầu không được chuyển từ kết quả lựa chọn qua so sánh đến báo giá

**Bằng chứng:** `SelectionPage.tsx:272` tạo `selection_context` khi báo giá trực tiếp. `comparisonState.ts:1` chỉ lưu `{scope, id}`; `ComparisonPage.tsx:180` mở báo giá với thông tin model, không truyền nhu cầu. Nếu model đã có nhu cầu trong danh sách báo giá, provider có thể giữ bản cũ; trường hợp chưa từng thêm báo giá sẽ không có nhu cầu từ bước lựa chọn.

**Ảnh hưởng:** hai đường đi từ cùng kết quả lựa chọn cho nội dung yêu cầu khác nhau. Khách chọn model sau khi so sánh có thể phải nhập lại nhu cầu.

**Đề xuất:** giữ ngữ cảnh nhu cầu theo từng model khi thêm vào so sánh; hiển thị tóm tắt ở bảng; chuyển tiếp sang báo giá và giữ bước khách xác nhận. Khi thay model, hỏi khách có áp dụng cùng nhu cầu và đánh giá lại nếu đủ dữ liệu. Không dùng trạng thái đạt từ client như một chứng nhận kỹ thuật.

### 3. P2 — Chưa có cơ chế khôi phục nhu cầu khi quay lại trang

**Bằng chứng:** `SelectionPage.tsx:46` giữ mục đích, câu trả lời và bước hiện tại bằng state của trang; URL chỉ khởi tạo danh mục. Danh sách so sánh có session storage riêng nhưng nhu cầu lựa chọn chưa có cơ chế tương ứng.

**Ảnh hưởng:** sau khi trang bị unmount hoặc tải lại, khách quay về có thể phải chọn loại thiết bị và nhập lại. Việc trình duyệt khôi phục trang có thể khác nhau; chưa xác nhận bằng thao tác UI trong lượt này.

**Đề xuất:** lưu bản nháp trong phiên gồm danh mục, mục đích, câu trả lời, đơn vị, từ khóa, bước và phiên bản cấu hình. Khi khôi phục, tải lại quy tắc và đánh giá lại; đánh dấu câu hỏi đã đổi để khách kiểm tra.

### 4. P2 — Giải thích chưa nối rõ yêu cầu với thông số thực tế

**Bằng chứng:** `SelectionResultCard.tsx:188` liệt kê lý do chung như “Thông số đã xác minh đáp ứng yêu cầu”; phần nguồn hiển thị riêng. `selectionPolicy.ts:75` kết luận tổng thể dựa trên điều kiện hard, trong khi nhãn `pass` trên card là “Đạt điều kiện đã kiểm tra”.

**Ảnh hưởng:** khách khó biết model đạt ở giá trị nào; model đạt các điều kiện bắt buộc nhưng không đạt một ưu tiên vẫn có thể mang nhãn tổng thể dễ hiểu thành đạt toàn bộ.

**Đề xuất:** giải thích mỗi tiêu chí bằng “Yêu cầu → thông số model → kết quả”. Ví dụ minh họa: “Yêu cầu IP65; model IP20; không đạt”. Dùng nhãn tổng thể “Đạt điều kiện bắt buộc” nếu có ưu tiên chưa đạt, và tách rõ các ưu tiên đó. Cho biết khách cần bổ sung thông tin hay phía Song Thành cần xác minh dữ liệu.

### 5. P2 — Bảng khác biệt đang gộp thiếu dữ liệu với khác thông số

**Bằng chứng:** `comparisonPolicy.ts:47` đánh dấu `different` khi một ô thiếu dữ liệu; UI gọi toàn bộ nhóm này là “thông số khác nhau”. API trả trạng thái từng nguồn nhưng `ComparisonPage.tsx:602` chỉ hiển thị nhãn và giá trị gốc, không hiển thị trạng thái xác minh đó.

**Ảnh hưởng:** khách có thể hiểu ô trống là model không có tính năng, hoặc coi giá trị chưa xác minh ngang với dữ liệu đã xác minh.

**Đề xuất:** tách “Khác giá trị” và “Chưa đủ dữ liệu”; hiển thị trạng thái xác minh trong phần nguồn. Giữ cảnh báo khác danh mục hiện có; khi chọn thêm, có thể ưu tiên gợi ý model cùng loại trước.

### 6. P2 — Chưa có bước xử lý rõ khi không có model đạt

**Bằng chứng:** `SelectionPage.tsx:744` chỉ hướng dẫn đổi điều kiện hoặc loại thiết bị khi danh sách trống. Khi tab tất cả vẫn có model unknown/fail, khách chưa có hướng dẫn riêng cho tình huống số model pass bằng 0.

**Đề xuất:** nếu không có model đạt, hiển thị “Chưa có model được xác nhận đáp ứng toàn bộ điều kiện bắt buộc”, cùng hai hướng: “Điều chỉnh nhu cầu” và “Gửi nhu cầu để kỹ thuật hỗ trợ”. Nếu chỉ còn dữ liệu chưa xác minh, nêu đúng lý do. Việc nới điều kiện phải để khách chủ động chọn, đồng thời chỉ rõ tiêu chí được thay đổi.

## Flow đề xuất

```mermaid
flowchart TD
  A[Khách cần tìm thiết bị] --> B{Đã biết mã model?}
  B -->|Có| C[Tìm mã và chọn đúng model]
  B -->|Chưa| D[Chọn loại thiết bị]
  D --> E{Đủ cấu hình hướng dẫn?}
  E -->|Có| F[Nhập mục đích và các điều kiện liên quan]
  E -->|Chưa| G[Tra cứu catalog / gửi nhu cầu tư vấn]
  F --> H[Kết quả kèm giải thích từng điều kiện]
  H --> I{Có model đạt điều kiện bắt buộc?}
  I -->|Có| J[Chọn 2-3 model để so sánh]
  I -->|Chưa có| K[Điều chỉnh nhu cầu / nhờ kỹ thuật kiểm tra]
  C --> J
  G --> C
  J --> L[So sánh khác biệt và đối chiếu nhu cầu đã giữ]
  L --> M[Chọn model / xem chi tiết]
  M --> N[Xác nhận nhu cầu theo mặt hàng]
  N --> O[Gửi yêu cầu tư vấn hoặc báo giá]
  K --> N
  L -->|Chỉnh nhu cầu| F
```

## Thứ tự thực hiện

1. Làm rõ chế độ tra cứu hiện tại và giữ bản nháp nhu cầu qua điều hướng.
2. Chuyển nhu cầu theo model từ lựa chọn → so sánh → báo giá.
3. Chuẩn bị và công bố quy tắc cho danh mục ưu tiên, cùng dữ liệu kỹ thuật đã xác minh.
4. Hoàn thiện giải thích kết quả, phân loại khác biệt/thiếu dữ liệu và hướng hỗ trợ khi không có model đạt.

Đo hiệu quả bằng tỷ lệ hoàn thành bước nhu cầu, thêm model vào so sánh, chuyển từ so sánh sang báo giá, gửi yêu cầu thành công và tỷ lệ không có model đạt. Không đặt mục tiêu định lượng trước khi có số liệu nền.

## Kiểm chứng và giới hạn

- Rà soát source frontend/API và tài liệu QA ngày 11/12/2026.
- Truy vấn DB local chỉ đọc, không thay đổi dữ liệu hoặc công bố quy tắc.
- **30/30 unit test qua**: comparison state (3), selection answers (3), selection flow (2), quote selection context (5), backend comparison (9), backend selection policy (8).
- Chưa chạy lại trình duyệt, E2E hoặc kiểm tra website triển khai trong lượt này. Các nhận xét về điều hướng là kết quả đọc source; cần nghiệm thu trên UI khi triển khai cải thiện.
- Báo cáo là đề xuất; chưa chỉnh sửa mã chức năng website.

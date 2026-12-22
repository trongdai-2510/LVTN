# Rà soát 36 tam giác khóa ngoại

Migration [202612220001](../api/migrations/202612220001_reduce_redundant_paths.js) giảm **36 xuống 30 tam giác** và **196 xuống 179 khóa ngoại**. Số bảng vẫn là 107, gồm 105 bảng nghiệp vụ và 2 bảng quản lý migration.

Một tam giác có hai đường đi từ A đến C, trực tiếp A → C và gián tiếp A → B → C. Một vòng tham chiếu cần có đường quay lại điểm xuất phát. Khi rà soát, sơ đồ không có vòng giữa các bảng khác nhau. Dữ liệu phân cấp trong `menu_item`, `product_category`, `sales_tax` và `selection_config_revision` cũng không có vòng.

**Vì sao lần trước tăng từ 35 lên 36?** Khi [gộp bảng thông số](../api/migrations/202612210002_merge_notes_and_specs.js), bảng `specification_group` có thể chứa thông số chung của nhóm hoặc thông số riêng của biến thể. Sơ đồ đếm cả hai đường ở dòng 34. Ràng buộc `spec_one_owner` buộc mỗi bản ghi chọn đúng một đường. Gỡ một khóa sẽ khiến một loại thông số có thể trỏ đến sản phẩm không tồn tại.

## Sáu tam giác đã loại bỏ

Mỗi dòng dưới đây ghi lại đường gián tiếp. Một khóa trực tiếp có thể tham gia nhiều tam giác. Bốn thay đổi về đường liên kết loại được sáu tam giác. Ngoài ra, 13 khóa đơn đã được hợp nhất vào khóa ghép cùng đích để kiểm tra cả mã bản ghi lẫn phạm vi của nó.

| STT | A → B → C | Cách giữ toàn vẹn |
|---:|---|---|
| 12 | import_pending_source → pending_variant → import_batch | Biến thể chờ nhập bắt buộc thuộc cùng lô với nguồn. |
| 13 | import_pending_source → raw_data → import_batch | Dòng Excel bắt buộc cùng lô với nguồn. Hai khóa ghép dùng chung mã lô, nên bỏ được cả truy vấn kiểm tra lặp trong trigger. Vẫn cấm sửa nguồn đã gắn. |
| 14 | media_ai_job → media_intake_item → media_intake_batch | Mỗi tác vụ bắt buộc gắn với một tệp đúng lô. Xóa tệp sẽ xóa tác vụ. Lô còn tệp vẫn bị chặn xóa. |
| 17 | nia_action_proposal → nia_conversation → admin_user | Khóa ghép buộc người lập đề xuất là chủ cuộc trò chuyện. Trước đây hai mã hợp lệ riêng lẻ vẫn có thể sai cặp. |
| 19 | pending_variant → data_conflict → import_batch | Có thể chưa có xung đột. Lô đã được bảo đảm qua nhóm bắt buộc ở dòng 21. Khi có xung đột, khóa ghép kiểm tra cùng lô. |
| 21 | pending_variant → pending_product_group → import_batch | Mỗi biến thể chờ nhập phải thuộc một nhóm của chính lô đó. Xóa nhóm sẽ xóa các biến thể chờ nhập tương ứng. |

## Ba mươi tam giác cần giữ

Các số liệu minh họa lấy từ bản sao trước đợt cập nhật. Số thứ tự theo tên ba bảng trước khi gỡ khóa.

| STT | A → B → C | Vì sao vẫn cần A → C |
|---:|---|---|
| 1 | brand → product_category → file_metadata | Logo hãng và biểu tượng danh mục là hai tệp riêng. |
| 2 | brand_page → banner → file_metadata | Ảnh hỗ trợ và ảnh chia sẻ của trang có thể khác ảnh banner. |
| 3 | brand_page → brand → file_metadata | Trang có ảnh riêng ngoài logo hãng. |
| 4 | brand_page_source → brand_page → file_metadata | Tệp nguồn cung cấp thông tin cho trang khác với ảnh hiển thị. |
| 5 | brand_page_stat → brand_page → file_metadata | Số liệu có thể cần tệp minh chứng riêng. |
| 6 | business_event → media_intake_batch → import_batch | Sự kiện nhập Excel có thể phát sinh độc lập với lô ảnh. |
| 7 | business_event → product_group_revision → admin_user | Người gây ra sự kiện hoặc tài khoản liên quan có thể khác tác giả và người duyệt. |
| 8 | customer_match_candidate → customer_match_review → customer_profile | Một lần đối chiếu có nhiều ứng viên, chỉ một hồ sơ được chọn. |
| 9 | customer_match_review → contact_request → customer_profile | Phải lưu được khách đã chọn lúc đối chiếu dù liên hệ đổi hồ sơ sau đó. |
| 10 | customer_match_review → quote_request → customer_profile | Kết quả đối chiếu cần độc lập với hồ sơ hiện tại trên phiếu báo giá. |
| 11 | import_error_log → raw_data → import_batch | Lỗi có thể thuộc cả lô. Xóa dòng gốc vẫn giữ lỗi và mã lô. |
| 15 | media_analysis_revision → media_ai_job → admin_user | Người thực hiện cần được lưu trong lịch sử ngay cả khi tác vụ đã bị xóa. |
| 16 | media_analysis_revision → media_ai_job → media_intake_item | Cả 41 bản phân tích cũ đều không có mã tác vụ nhưng vẫn phải gắn với tệp. |
| 18 | pending_product_group → data_conflict → import_batch | Nhóm không có xung đột vẫn phải thuộc lô nhập. |
| 20 | pending_variant → pending_product_group → data_conflict | Xung đột của một biến thể có thể khác xung đột chung của nhóm. |
| 22 | product_group → brand → file_metadata | Ảnh đại diện và ảnh chia sẻ sản phẩm khác logo hãng. |
| 23 | product_group → brand → product_category | Một hãng có thể bán sản phẩm thuộc nhiều danh mục. |
| 24 | product_group → product_category → file_metadata | Ảnh sản phẩm khác biểu tượng danh mục. |
| 25 | product_highlight_spec → product_variant → product_group | API hỗ trợ thông số nổi bật áp dụng chung cho cả nhóm mà không chọn biến thể. |
| 26 | product_image → product_group → file_metadata | Thư viện ảnh có nhiều tệp ngoài ảnh đại diện của nhóm. |
| 27 | product_image → product_variant → product_group | 330 ảnh chỉ thuộc nhóm. Khi có biến thể, khóa ghép buộc đúng nhóm. |
| 28 | project_gallery → project → file_metadata | Ảnh trong thư viện dự án có thể khác ảnh bìa. |
| 29 | quote_item → product_variant → product_group | 3 trong 6 dòng báo giá chỉ chọn nhóm sản phẩm. |
| 30 | request_followup → sales_policy → admin_user | Người chi hoa hồng có thể khác người tạo chính sách. |
| 31 | request_followup_entry → request_followup → admin_user | Người ghi tương tác có thể khác người chi hoa hồng. |
| 32 | sales_return → request_followup → admin_user | Người lập và người duyệt đổi trả có thể khác người chi hoa hồng. |
| 33 | sales_tax_category → sales_tax → admin_user | Người gán hoặc gỡ thuế cho danh mục có thể khác người tạo kỳ thuế. |
| 34 | specification_group → product_variant → product_group | Thông số chung chỉ trỏ đến nhóm, thông số riêng chỉ trỏ đến biến thể. |
| 35 | technical_document → product_group → file_metadata | Tệp kỹ thuật khác ảnh sản phẩm. |
| 36 | technical_document → product_variant → product_group | 15 trong 17 tài liệu chỉ gắn với nhóm sản phẩm. |

## Tự kiểm tra trên PostgreSQL

Truy vấn dưới đây liệt kê từng bộ ba bảng khác nhau trong schema `public`. Nhiều khóa cùng chiều giữa một cặp bảng chỉ tính một lần. Cột cuối cho biết tổng số tam giác.

```sql
WITH edges AS (
  SELECT DISTINCT conrelid AS src, confrelid AS dst
  FROM pg_constraint
  WHERE contype = 'f' AND connamespace = 'public'::regnamespace
    AND conrelid <> confrelid
)
SELECT ab.src::regclass::text AS a, ab.dst::regclass::text AS b,
       bc.dst::regclass::text AS c, count(*) OVER () AS total
FROM edges ab
JOIN edges bc ON bc.src = ab.dst
JOIN edges ac ON ac.src = ab.src AND ac.dst = bc.dst
ORDER BY 1, 2, 3;
```

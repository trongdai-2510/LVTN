import { ApiClientError } from '@/lib/api-client';

export function niaErrorText(error: unknown) {
  if (!(error instanceof ApiClientError)) return 'Chưa thể hoàn tất thao tác. Hãy thử lại.';
  const messages: Record<string,string> = {
    NIA_READ_ONLY:'Mục Tìm thông tin chỉ tra cứu dữ liệu. Chọn Chỉnh sửa nội dung nếu bạn muốn NIA cập nhật.',
    NIA_MEDIA_REPLY_STALE:'Câu hỏi hoặc tệp đã thay đổi. Mở lại cuộc trao đổi để NIA lấy tiến độ mới; câu trả lời bạn nhập vẫn được giữ.',
    NIA_MEDIA_MODEL_REQUIRED:'Sản phẩm có nhiều model. Chọn đúng model nhận ảnh để NIA xử lý tiếp.',
    NIA_UNVERIFIED_SOURCE:'NIA chưa kiểm chứng được nguồn của câu trả lời. Các bước đã lưu vẫn được giữ lại; hãy kiểm tra lại kết quả trong cuộc trao đổi.',
    NIA_STALE_PROPOSAL:'Dữ liệu đã thay đổi từ lúc xem trước. Nhờ NIA kiểm tra lại và tạo thay đổi mới.',
    NIA_PROPOSAL_EXPIRED:'Thay đổi này đã hết hạn hoặc bị hủy. Nhờ NIA kiểm tra và chuẩn bị lại.',
    PRODUCT_REVISION_STALE:'Bản đang công bố đã thay đổi. Mở bản sửa để đối chiếu với dữ liệu mới trước khi gửi lại.',
    PRODUCT_REVISION_SOURCE_CHANGED:'Sản phẩm hoặc dữ liệu nguồn không còn khả dụng. Mở sản phẩm để kiểm tra lại.',
    PRODUCT_REVISION_DECIDED:'Bản sửa này đã được xử lý. Tải lại cuộc trò chuyện để xem kết quả.',
    PRODUCT_REVISION_COMMIT_FAILED:'Hệ thống chưa lưu được đầy đủ thay đổi nên đã hủy bước công bố. Bản đang công bố vẫn giữ nguyên; cần kiểm tra lỗi lưu dữ liệu.',
    NIA_COMMIT_UNVERIFIED:'Chưa gán được tệp vào sản phẩm; dữ liệu chưa được thay đổi. Mở đợt ảnh để kiểm tra tệp và sản phẩm đích.',
    NIA_BUSY:'NIA đang xử lý một yêu cầu khác. Chờ yêu cầu đó xong rồi thử lại.',
  };
  return messages[error.code] ?? error.message;
}

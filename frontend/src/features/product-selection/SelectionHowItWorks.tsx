export function SelectionHowItWorks({ mode }: { mode?: 'basic' | 'guided' }) {
  return <details className="mb-5 rounded-lg border border-borderSoft bg-white p-4 text-sm leading-6 text-body">
    <summary className="cursor-pointer font-semibold text-secondary">Dữ liệu gợi ý lấy từ đâu và được đối chiếu thế nào?</summary>
    <ol className="mt-3 list-decimal space-y-2 pl-5">
      <li><strong>Nguồn dữ liệu:</strong> sản phẩm và model đã công bố của Song Thanh; thông số nhóm, thông số model và thuộc tính model được lưu trong hệ thống. Thông số hiển thị chưa đồng nghĩa đã được xác minh.</li>
      <li><strong>Cách đối chiếu:</strong> bộ câu hỏi và quy tắc đã công bố cho danh mục chuyển câu trả lời thành điều kiện có đơn vị rõ ràng. Chỉ dữ liệu đã xác minh, còn hiệu lực và áp dụng đúng model được dùng để kết luận đạt.</li>
      <li><strong>Cách xếp kết quả:</strong> model đạt điều kiện bắt buộc đứng trước; trong từng nhóm, ưu tiên model đáp ứng nhiều ưu tiên khách đã chọn hơn và ít ưu tiên không đạt hơn. Không tự nới điều kiện bắt buộc, suy thông số từ mã model hoặc coi dữ liệu thiếu là đạt.</li>
    </ol>
    <p className="mt-3">Dữ liệu thiếu, cũ hoặc mâu thuẫn sẽ hiện “Cần kiểm tra thêm”. Mỗi kết quả cho biết yêu cầu, dữ liệu nguồn và lý do đối chiếu. Kết quả chỉ áp dụng cho điều kiện đã nhập; điều kiện công trình còn thiếu cần được tư vấn thêm.</p>
    {mode === 'basic' && <p className="mt-3 font-semibold text-secondary">Danh mục này chưa có bộ quy tắc hướng dẫn được công bố. Hiện chỉ tra cứu catalog, chưa thể kết luận model phù hợp với nhu cầu.</p>}
  </details>;
}

import type { ExportTable } from '@/lib/exportFile';
import { awaitingAllInvoices, val, type Staff } from './careMetrics';

export function careExportTables(staff: Staff[], reviewsOnly: boolean): ExportTable[] {
  const reviews: ExportTable = {
    title: 'Đánh giá',
    rows: staff.map(({ name, metrics: m, reviews }) => {
      const review = reviews[0];
      const rated = val(m, 'rated');
      return {
        'Nhân viên': name,
        'Điểm khách': rated ? val(m, 'stars') / rated : 'Chưa có',
        'Lượt đánh giá': rated,
        'Từ 1 đến 3 sao': val(m, 'low'),
        'Giao tiếp với khách': review?.communication ?? '',
        'Giữ đúng cam kết': review?.reliability ?? '',
        'Giải quyết vấn đề': review?.resolution ?? '',
        'Điểm quản lý': review ? (review.communication + review.reliability + review.resolution) / 3 : 'Chưa chấm',
        'Nhân viên xem': !review ? '—' : review.acknowledged_at ? 'Đã đọc' : 'Chưa đọc',
      };
    }),
  };
  const service: ExportTable = {
    title: 'Chăm sóc',
    rows: staff.map(({ name, metrics: m }) => ({
      'Nhân viên': name,
      'Tư vấn xong': val(m, 'resolved'),
      'Hẹn đúng giờ': val(m, 'on_time'),
      'Hẹn có kết quả': val(m, 'completed'),
      'Tỷ lệ đúng giờ': val(m, 'completed') ? val(m, 'on_time') / val(m, 'completed') : '—',
      'Lượt sau bán': val(m, 'serviced'),
      'Lần trả chứng từ': val(m, 'returned'),
      'Quá hẹn hiện tại': val(m, 'overdue'),
    })),
  };
  const sales: ExportTable = {
    title: 'Kết quả bán hàng',
    rows: staff.map(({ name, metrics: m }) => {
      const closed = val(m, 'won') + val(m, 'lost');
      return {
        'Nhân viên': name,
        'Tiếp nhận': val(m, 'received'),
        'Đã báo giá': val(m, 'quoted'),
        'Đơn duyệt': val(m, 'won'),
        'Không chốt': val(m, 'lost'),
        'Tỷ lệ chốt': closed ? val(m, 'won') / closed : '—',
        'Giá trị đơn đã duyệt': val(m, 'approved_value'),
        'Doanh số thuần trước thuế': awaitingAllInvoices(m) ? 'Chờ đối chiếu' : val(m, 'revenue'),
      };
    }),
  };
  const finance: ExportTable[] = [
    {
      title: 'Doanh số và thuế',
      rows: staff.map(({ name, metrics: m }) => {
        const waiting = awaitingAllInvoices(m);
        return {
          'Nhân viên': name,
          'Doanh số duyệt trước thuế': waiting ? 'Chờ đối chiếu' : val(m, 'revenue') + val(m, 'goods'),
          'Hàng trả trước thuế': val(m, 'goods'),
          'Doanh số thuần trước thuế': waiting ? 'Chờ đối chiếu' : val(m, 'revenue'),
          'GTGT sau điều chỉnh': waiting ? 'Chờ đối chiếu' : val(m, 'tax'),
          'Đơn chờ đối chiếu hóa đơn': val(m, 'legacy'),
          'Giá trị đơn chờ đối chiếu': val(m, 'legacy_amount'),
        };
      }),
    },
    {
      title: 'Hoa hồng',
      rows: staff.map(({ name, metrics: m }) => ({
        'Nhân viên': name,
        'Hoa hồng ban đầu': val(m, 'earned') + val(m, 'reduction'),
        'Giảm hoa hồng': val(m, 'reduction'),
        'Hoa hồng sau điều chỉnh': val(m, 'earned'),
        'Đã chi theo phiếu': val(m, 'paid'),
        'Chênh lệch đã đối soát': val(m, 'reconciled'),
        'Chưa chi hiện tại': val(m, 'pending'),
      })),
    },
    {
      title: 'Đổi trả',
      rows: staff.map(({ name, metrics: m }) => ({
        'Nhân viên': name,
        'Đã hoàn khách': val(m, 'refunded'),
        'Đối trừ đơn mới': val(m, 'offset_value'),
        'Thu thêm khi đổi': val(m, 'extra_paid'),
        'Chờ hoàn / đối trừ': val(m, 'refund_due'),
        'Chênh lệch chờ đối soát': val(m, 'variance'),
      })),
    },
  ];
  return reviewsOnly ? [reviews, service, sales, ...finance] : [sales, ...finance, service, reviews];
}

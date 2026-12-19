export function canSeeSales(roles: string[], permissions: string[]) {
  return (roles.includes('super_admin') || roles.includes('sales_admin')) &&
    (permissions.includes('contact.read') || permissions.includes('quote.read'));
}
export const endpoint = '/song-thanh/care-report';
export const criteria = {
  communication: 'Giao tiếp với khách',
  reliability: 'Giữ đúng cam kết',
  resolution: 'Giải quyết vấn đề',
};
export const labels = {
  received: 'Phiếu tiếp nhận',
  quoted: 'Phiếu đã báo giá',
  won: 'Đơn đã duyệt',
  lost: 'Không chốt',
  resolved: 'Tư vấn xong',
  rated: 'Điểm khách chấm',
  low: 'Từ 1 đến 3 sao',
  serviced: 'Lượt sau bán đã xong',
  completed: 'Hẹn đúng giờ',
  returned: 'Lần trả chứng từ',
  earned: 'Hoa hồng sau điều chỉnh',
  paid: 'Đã chi',
  active: 'Đang xử lý',
  overdue: 'Quá hẹn',
  callback: 'Cần gọi lại',
  pending: 'Hoa hồng chưa chi',
  refunded: 'Đã hoàn khách',
  offset_value: 'Đối trừ đơn mới',
  extra_paid: 'Thu thêm khi đổi',
  refund_due: 'Chờ hoàn / đối trừ',
  variance: 'Chênh lệch chờ đối soát',
  revenue: 'Doanh số thuần trước thuế',
  goods: 'Hàng trả trước thuế',
  tax: 'GTGT sau điều chỉnh',
  reduction: 'Giảm hoa hồng',
  legacy: 'Đơn cũ chưa tách thuế',
};
export type Key = keyof typeof labels;
export type Values = Partial<Record<Key | 'approved_value' | 'on_time' | 'stars' | 'legacy_amount', number | string>>;
export type Review = Record<keyof typeof criteria, number> & {
  author: string;
  revision: number;
  comment: string;
  goal: string;
  created_at: string;
  acknowledged_at: string | null;
};
export type Staff = { staff: number; name: string; previous_goal?: string; metrics: Values; reviews: Review[]; can_review: boolean };
export type Trend = { period: string; staff: number; received: number; won: number; revenue: string; approved_value: string; earned: string };
export type Report = {
  warnings?: { days: number; ends: string }[];
  manager: boolean;
  trend: Trend[];
  items: Staff[];
};
export const currentMonth = () => new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 7);
export const amount = (v: number) => v.toLocaleString('vi-VN') + ' đ';
export const val = (m: Values, key: keyof Values) => Number(m[key] ?? 0);
export const ratio = (a: number, b: number) => (b ? Math.round((100 * a) / b) + '%' : '—');
export const average = (m: Values) =>
  val(m, 'rated')
    ? (val(m, 'stars') / val(m, 'rated')).toLocaleString('vi-VN', { maximumFractionDigits: 2 }) + '/5'
    : 'Chưa có';
export const closeRate = (m: Values) => ratio(val(m, 'won'), val(m, 'won') + val(m, 'lost'));
export const reviewMark = (r: Pick<Review, keyof typeof criteria>) =>
  ((r.communication + r.resolution + r.reliability) / 3).toLocaleString('vi-VN', {
    maximumFractionDigits: 2,
  }) + '/5';
export function sumMetrics(rows: Pick<Staff, 'metrics'>[]) {
  const total: Values = {};
  for (const {metrics} of rows) {
    for (const key of Object.keys(metrics) as (keyof Values)[]) {
      total[key] = val(total, key) + val(metrics, key);
    }
  }
  return total;
}
export const showNet = (m: Values, unavailable = 'Chưa tách thuế') =>
  val(m, 'legacy') > 0 && val(m, 'legacy') === val(m, 'won') && !val(m, 'goods')
    ? unavailable : amount(val(m, 'revenue'));

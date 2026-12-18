'use client';
import { CollapsibleSection } from '@/components/ui/CollapsibleSection';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { apiClient } from '@/lib/api-client';
import { SalesSettings } from './SalesSettings';
import { statuses } from './ReturnPanel';
import { CareStage, stageKey } from './CareStage';
import styles from './followup.module.css';

type Task = {
  id: string;
  source: 'contact' | 'quote';
  full_name: string;
  created_at: string;
  phone?: string;
  subject?: string;
  channel: string;
  stage: string;
  is_demo?: boolean;
  reconcile?: boolean;
  paid_value?: string;
  price_review?: boolean;
  return_status?: string;
  paid_at?: string;
  commission?: string;
  order_ref?: string;
  response?: string;
  appointment?: string;
  service_kind?: string;
  serviced_at?: string;
  next_step?: string;
  display_name?: string;
};
type Result = {
  staff: number;
  display_name: string;
  pending: string | null;
  paid: string | null;
  resolved: string;
  won: string;
  lost: string;
  commission: string | null;
  score: string | null;
  ratings: string;
};
type Queue = {
  manager: boolean;
  sales?: boolean;
  warnings?: { days: number; ends: string }[];
  unread_month?: string;
  counts: Record<string, number>;
  items: Task[];
  results: Result[];
  more: boolean;
};
const filters: Record<string, string> = {
  active: 'Đang xử lý',
  unassigned: 'Chưa giao',
  assigned: 'Mới giao',
  scheduled: 'Sắp hẹn',
  due: 'Quá hẹn',
  aftercare: 'Sau bán',
  callback: 'Cần gọi lại',
  quoted: 'Báo giá',
  ordered: 'Chờ chứng từ',
  review: 'Đối soát',
  pending: 'Chờ chi',
  paid: 'Đã chi',
  serviced: 'Đã hỗ trợ sau bán',
  closed: 'Đã đóng',
  demo: 'Đơn thử',
};
const money = (value?: string | null) => Number(value ?? 0).toLocaleString('vi-VN') + ' đ';

export function FollowupQueue({
  compact = false,
  initial = 'active',
  initialStaff = '',
}: {
  compact?: boolean;
  initial?: string;
  initialStaff?: string;
}) {
  const [filter, setFilter] = useState(Object.keys(filters).includes(initial) ? initial : 'active'),
    [staff, setStaff] = useState(initialStaff);
  const [term, setTerm] = useState('');
  const [search, setSearch] = useState('');
  useEffect(() => {
    const timer = setTimeout(() => {
      setSearch(term.trim());
      setOffset(0);
    }, 300);
    return () => clearTimeout(timer);
  }, [term]);
  const [offset, setOffset] = useState(0);
  const [data, setData] = useState<Queue | null>(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    let active = true;
    let sequence = 0;
    function refresh() {
      const current = ++sequence;
      apiClient
        .get<Queue>(
          '/song-thanh/followup-queue?offset=' +
            offset +
            '&filter=' +
            filter +
            '&staff=' +
            staff +
            (compact ? '&summary=1' : '&q=' + encodeURIComponent(search)),
        )
        .then((result) => {
          if (active && sequence === current) {
            setData(result);
            setError(false);
          }
        })
        .catch(() => {
          if (active && sequence === current) {
            setData(null);
            setError(true);
          }
        });
    }
    refresh();
    const timer = setInterval(refresh, 60000);
    window.addEventListener('focus', refresh);
    window.addEventListener('sales-settings-changed', refresh);
    window.addEventListener('operations-inbox-changed', refresh);
    return () => {
      active = false;
      clearInterval(timer);
      window.removeEventListener('focus', refresh);
      window.removeEventListener('sales-settings-changed', refresh);
      window.removeEventListener('operations-inbox-changed', refresh);
    };
  }, [offset, filter, staff, compact, search]);
  if (error) return <p role="alert">Không tải được lịch chăm sóc.</p>;
  if (!data) return null;
  if (compact) {
    const priorities = [
      'due',
      'callback',
      data.manager ? 'unassigned' : 'assigned',
      'review',
      'pending',
      'aftercare',
      'scheduled',
    ];
    const urgent = priorities.filter((key) => data.counts?.[key] > 0).slice(0, 2);
    return (
      <nav className={styles.quick} aria-label="Chăm sóc và hoa hồng">
        <Link href="/work?care=active">Chăm sóc khách hàng</Link>
        {urgent.map((key) => (
          <Link key={key} href={'/work?care=' + key} data-alert={key === 'due' || key === 'callback'}>
            {filters[key]} <b>{data.counts[key]}</b>
          </Link>
        ))}
        {data.manager && !!data.warnings?.length && (
          <span className={styles.taxAlert}>
            <SalesSettings
              setup="tax"
              trigger={
                data.warnings.length +
                ' quy định thuế sắp hết hạn · Gần nhất ' +
                data.warnings[0].ends.split('-').reverse().join('/')
              }
            />
          </span>
        )}
        {(data.sales || data.manager) && (
          <Link
            className={styles.reportLink}
            href={'/work?performance=' + (data.unread_month || 'month')}
            data-new={!!data.unread_month}
          >
            {data.unread_month
              ? 'Đánh giá chưa đọc'
              : data.manager
                ? 'Báo cáo và đánh giá'
                : 'Kết quả của tôi'}
          </Link>
        )}
      </nav>
    );
  }
  return (
    <section className={styles.panel} aria-label="Lịch chăm sóc">
      <div className={styles.head}>
        <h2>Chăm sóc khách hàng</h2>
        <input
          type="search"
          className={styles.findCare}
          aria-label="Tìm phiếu chăm sóc"
          placeholder="Tên khách, số điện thoại, mã đơn…"
          value={term}
          maxLength={120}
          onChange={(e) => setTerm(e.target.value)}
        />
        <select
          aria-label="Lọc lịch chăm sóc"
          value={filter}
          onChange={(e) => {
            setFilter(e.target.value);
            setOffset(0);
          }}
        >
          {Object.entries(filters)
            .filter(([key]) => key !== 'unassigned' || data.manager)
            .map(([key, title]) => (
              <option key={key} value={key}>
                {title} ({data.counts?.[key] ?? 0})
              </option>
            ))}
        </select>
        {data.manager && (staff || data.results.length > 0) && (
          <select
            aria-label="Lọc theo nhân viên"
            value={staff}
            onChange={(e) => {
              setStaff(e.target.value);
              setOffset(0);
            }}
          >
            <option value="">Tất cả nhân viên</option>
            {staff && !data.results.some((r) => String(r.staff) === staff) && (
              <option value={staff}>NV{staff}</option>
            )}
            {data.results.map((r) => (
              <option key={r.staff} value={r.staff}>
                {r.display_name} · NV{r.staff}
              </option>
            ))}
          </select>
        )}
      </div>
      <div className={styles.body}>
        {data.items.map((item) => (
          <Link className={styles.task} key={item.source + item.id} href={'/' + item.source + 's/' + item.id}>
            <div>
              <strong>{item.full_name}</strong>
              {item.is_demo && <b> · Đơn thử</b>} {item.phone && <span>· {item.phone}</span>}
              <small>
                {item.appointment && item.order_ref
                  ? item.order_ref
                  : item.source === 'quote'
                    ? 'Báo giá'
                    : 'Liên hệ'}{' '}
                · {item.channel} · {item.display_name || 'Chưa phân công'}
              </small>
            </div>
            <div>
              {item.reconcile ? (
                <strong>Đối soát chênh lệch</strong>
              ) : item.return_status ? (
                <strong>Đổi trả · {statuses[item.return_status]}</strong>
              ) : item.price_review ? (
                <strong>Chờ duyệt giá</strong>
              ) : (
                <CareStage stage={stageKey(item.stage, item.response, item.paid_at)} />
              )}
              <small>
                {item.service_kind && <strong>{item.service_kind} · </strong>}
                {item.next_step ||
                  (filter === 'aftercare'
                    ? 'Chưa hẹn sau giao'
                    : filter === 'serviced' && item.serviced_at
                      ? 'Đã xử lý · ' + new Date(item.serviced_at).toLocaleDateString('vi-VN')
                      : item.subject)}
              </small>
            </div>
            {!item.appointment && !item.order_ref && (
              <small>Nhận lúc {new Date(item.created_at).toLocaleString('vi-VN')}</small>
            )}
            {item.order_ref && !item.appointment && (
              <div>
                <strong>{item.order_ref}</strong>
                {item.commission != null && (
                  <small>
                    {item.is_demo ? 'Mô phỏng' : item.paid_at ? 'Đã chi' : 'Đã duyệt'} ·{' '}
                    {money(item.paid_at ? (item.paid_value ?? item.commission) : item.commission)}
                  </small>
                )}
              </div>
            )}
            {item.appointment && (
              <time
                dateTime={item.appointment}
                className={Date.parse(item.appointment) < Date.now() ? styles.error : ''}
              >
                {Date.parse(item.appointment) < Date.now() ? 'Quá hẹn · ' : ''}
                {new Date(item.appointment).toLocaleString('vi-VN', {
                  dateStyle: 'short',
                  timeStyle: 'short',
                })}
              </time>
            )}
          </Link>
        ))}
        {!data.items.length && <p>Không có hồ sơ trong mục “{filters[filter]}”.</p>}
        {(offset > 0 || data.more) && (
          <div className={styles.row}>
            <button disabled={!offset} onClick={() => setOffset(offset - 10)}>
              Trang trước
            </button>
            <button disabled={!data.more} onClick={() => setOffset(offset + 10)}>
              Trang sau
            </button>
          </div>
        )}
        {data.results.length > 0 && (
          <CollapsibleSection
            compact
            title="Kết quả nhân viên và hoa hồng"
            className="border-t border-border pt-2"
          >
            <div className={styles.table}>
              <table>
                <thead>
                  <tr>
                    <th>Nhân viên</th>
                    <th>Đơn đã duyệt</th>
                    <th>Không chốt</th>
                    <th>Đánh giá</th>
                    <th>Tư vấn xong</th>
                    <th>Chưa chi</th>
                    <th>Đã chi</th>
                  </tr>
                </thead>
                <tbody>
                  {data.results
                    .filter((r) => !staff || String(r.staff) === staff)
                    .map((row) => (
                      <tr key={row.staff}>
                        <td>
                          {row.display_name || 'Tài khoản cũ'} <small>· NV{row.staff}</small>
                        </td>
                        <td>{row.won}</td>
                        <td>{row.lost}</td>
                        <td>{row.score ? row.score + '/5 (' + row.ratings + ' lượt)' : 'Chưa có'}</td>
                        <td>{row.resolved}</td>
                        <td>{money(row.pending)}</td>
                        <td>{money(row.paid)}</td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
            <small>
              Tính trên hồ sơ đang hoạt động. Chưa chi bao gồm đơn đang cần gọi lại. Chỉ ghi phiếu chi sau khi
              xử lý xong.
            </small>
          </CollapsibleSection>
        )}
      </div>
    </section>
  );
}

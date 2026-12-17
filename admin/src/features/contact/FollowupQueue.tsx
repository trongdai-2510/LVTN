'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { apiClient } from '@/lib/api-client';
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
  paid_at?: string;
  commission?: string;
  order_ref?: string;
  response?: string;
  appointment?: string;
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
  callback: 'Cần gọi lại',
  quoted: 'Báo giá',
  ordered: 'Chờ chứng từ',
  review: 'Đối soát',
  pending: 'Chờ chi',
  paid: 'Đã chi',
  closed: 'Đã đóng',
};
const money = (value?: string | null) => Number(value ?? 0).toLocaleString('vi-VN') + ' đ';

export function FollowupQueue({
  compact = false,
  initial = 'active',
}: {
  compact?: boolean;
  initial?: string;
}) {
  const [filter, setFilter] = useState(Object.keys(filters).includes(initial) ? initial : 'active'),
    [staff, setStaff] = useState('');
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
            (compact ? '&summary=1' : ''),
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
    window.addEventListener('operations-inbox-changed', refresh);
    return () => {
      active = false;
      clearInterval(timer);
      window.removeEventListener('focus', refresh);
      window.removeEventListener('operations-inbox-changed', refresh);
    };
  }, [offset, filter, staff, compact]);
  if (error) return <p role="alert">Không tải được lịch chăm sóc.</p>;
  if (!data) return null;
  if (compact)
    return (
      <nav className={styles.quick} aria-label="Chăm sóc và hoa hồng">
        <Link href="/work?care=active">
          <strong>Chăm sóc khách hàng</strong>
          <small>Xem công việc →</small>
        </Link>
        {[
          data.manager ? 'unassigned' : 'assigned',
          'scheduled',
          'due',
          'callback',
          'quoted',
          'ordered',
          'review',
          'pending',
        ].map((key) => (
          <Link key={key} data-step={key} href={'/work?care=' + key}>
            <b>{data.counts?.[key] ?? 0}</b>
            {filters[key]}
          </Link>
        ))}
      </nav>
    );
  return (
    <section className={styles.panel} aria-label="Lịch chăm sóc">
      <div className={styles.head}>
        <h2>Chăm sóc khách hàng</h2>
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
            {data.results.map((r) => (
              <option key={r.staff} value={r.staff}>
                {r.display_name} · NV{r.staff}
              </option>
            ))}
          </select>
        )}
      </div>
      <div className={styles.body}>
        <div className={styles.filters} role="group" aria-label="Lọc lịch chăm sóc">
          {Object.entries(filters)
            .filter(([key]) => key !== 'unassigned' || data.manager)
            .map(([key, title]) => (
              <button
                key={key}
                data-step={key}
                aria-pressed={key === filter}
                onClick={() => {
                  setFilter(key);
                  setOffset(0);
                }}
              >
                {title} <b>{data.counts?.[key] ?? 0}</b>
              </button>
            ))}
        </div>
        {data.items.map((item) => (
          <Link className={styles.task} key={item.source + item.id} href={'/' + item.source + 's/' + item.id}>
            <div>
              <strong>{item.full_name}</strong> {item.phone && <span>· {item.phone}</span>}
              <small>
                {item.source === 'quote' ? 'Báo giá' : 'Liên hệ'} · {item.channel} ·{' '}
                {item.display_name || 'Chưa phân công'}
              </small>
            </div>
            <div>
              <CareStage stage={stageKey(item.stage, item.response, item.paid_at)} />
              <small>{item.next_step || item.subject}</small>
            </div>
            {!item.appointment && !item.order_ref && (
              <small>Nhận lúc {new Date(item.created_at).toLocaleString('vi-VN')}</small>
            )}
            {item.order_ref && !item.appointment && (
              <div>
                <strong>{item.order_ref}</strong>
                {item.commission != null && (
                  <small>
                    {item.paid_at ? 'Đã chi' : 'Đã duyệt'} · {money(item.commission)}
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
          <details>
            <summary>Kết quả nhân viên và hoa hồng</summary>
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
          </details>
        )}
      </div>
    </section>
  );
}

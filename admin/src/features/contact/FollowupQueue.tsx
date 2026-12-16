'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { apiClient } from '@/lib/api-client';
import styles from './followup.module.css';

type Task = {
  id: string;
  source: 'contact' | 'quote';
  full_name: string;
  stage: string;
  appointment?: string;
  next_step?: string;
  display_name?: string;
};
type Result = {
  staff: number;
  display_name: string;
  won: string;
  lost: string;
  commission: string | null;
  score: string | null;
  ratings: string;
};
type Queue = { items: Task[]; results: Result[]; more: boolean };
const stages: Record<string, string> = {
  callback: 'Cần gọi lại',
  open: 'Đã hẹn',
  quoted: 'Theo dõi báo giá',
  ordered: 'Chờ chứng từ',
  review: 'Chờ đối soát',
};

export function FollowupQueue() {
  const [offset, setOffset] = useState(0);
  const [data, setData] = useState<Queue | null>(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    let active = true;
    let sequence = 0;
    function refresh() {
      const current = ++sequence;
      apiClient
        .get<Queue>('/song-thanh/followup-queue?offset=' + offset)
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
  }, [offset]);
  if (error) return <p role="alert">Không tải được lịch chăm sóc.</p>;
  if (!data || (!data.items.length && !data.results.length && !offset)) return null;
  return (
    <section className={styles.panel} aria-label="Lịch chăm sóc">
      <div className={styles.head}>
        <h2>Chăm sóc khách hàng</h2>
        <span className={styles.badge}>Lịch hẹn và đối soát</span>
      </div>
      <div className={styles.body}>
        {data.items.map((item) => (
          <Link className={styles.task} key={item.source + item.id} href={'/' + item.source + 's/' + item.id}>
            <div>
              <strong>{item.full_name}</strong>
              <small>
                {item.source === 'quote' ? 'Báo giá' : 'Liên hệ'} · {item.display_name || 'Chưa phân công'}
              </small>
            </div>
            <div>
              <b>{stages[item.stage]}</b>
              <small>{item.next_step}</small>
            </div>
            {item.appointment && (
              <time
                dateTime={item.appointment}
                className={Date.parse(item.appointment) < Date.now() ? styles.error : ''}
              >
                {new Date(item.appointment).toLocaleString('vi-VN', {
                  dateStyle: 'short',
                  timeStyle: 'short',
                })}
              </time>
            )}
          </Link>
        ))}
        {!data.items.length && <p>Đã xử lý hết lịch chăm sóc.</p>}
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
                    <th>Hoa hồng đã duyệt</th>
                  </tr>
                </thead>
                <tbody>
                  {data.results.map((row) => (
                    <tr key={row.staff}>
                      <td>{row.display_name || 'Tài khoản cũ'} <small>· NV{row.staff}</small></td>
                      <td>{row.won}</td>
                      <td>{row.lost}</td>
                      <td>{row.score ? row.score + '/5 (' + row.ratings + ' lượt)' : 'Chưa có'}</td>
                      <td>{Number(row.commission).toLocaleString('vi-VN')} đ</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <small>Tính trên hồ sơ đang hoạt động. Hoa hồng đã duyệt chưa phản ánh việc chi trả.</small>
          </details>
        )}
      </div>
    </section>
  );
}

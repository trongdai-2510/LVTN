'use client';
import Link from 'next/link';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { apiClient, ApiClientError } from '@/lib/api-client';
import { downloadExportFile } from '@/lib/exportFile';
import { SalesSettings } from './SalesSettings';
import { Download, X } from '@/components/icons';
import css from './careReport.module.css';
import { CareStage, stageKey } from './CareStage';

const endpoint = '/song-thanh/care-report';
const criteria = {
  communication: 'Giao tiếp với khách',
  reliability: 'Giữ đúng cam kết',
  resolution: 'Giải quyết vấn đề',
};
const labels = {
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
type Key = keyof typeof labels;
type Values = Partial<Record<Key | 'on_time' | 'stars' | 'legacy_amount', number | string>>;
type Review = Record<keyof typeof criteria, number> & {
  author: string;
  revision: number;
  comment: string;
  goal: string;
  created_at: string;
  acknowledged_at: string | null;
};
type Staff = { staff: number; name: string; metrics: Values; reviews: Review[]; can_review: boolean };
type Trend = { period: string; staff: number; received: number; won: number; revenue: string };
type Report = {
  warnings?: { days: number; ends: string }[];
  manager: boolean;
  trend: Trend[];
  items: Staff[];
};
type RecordItem = {
  source: string;
  id: string;
  staff: number;
  full_name: string;
  order_ref?: string;
  stage?: string;
  status: string;
  paid_at?: string;
  rated_at?: string;
  approved_at?: string;
  amount?: string;
  tax_amount?: string | null;
  turnover: string;
  refunded: string;
  extra_paid: string;
  offset_value: string;
  refund_due: string;
  variance: string;
  goods: string;
  tax: string;
  reduction: string;
  earnings: string;
  due_value: string;
  paid_value: string;
  score?: number;
  feedback?: string;
  appointment?: string;
  commission?: string;
  serviced?: number;
  returned?: number;
  completed?: number;
  on_time?: number;
};
const currentMonth = () => new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 7);
const displayDate = (v: string) =>
  new Date(v).toLocaleString('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh',
    dateStyle: 'medium',
    timeStyle: 'short',
  });
const amount = (v: number) => v.toLocaleString('vi-VN') + ' đ';
const val = (m: Values, key: keyof Values) => Number(m[key] ?? 0);
const ratio = (a: number, b: number) => (b ? Math.round((100 * a) / b) + '%' : '—');
const average = (m: Values) =>
  val(m, 'rated')
    ? (val(m, 'stars') / val(m, 'rated')).toLocaleString('vi-VN', { maximumFractionDigits: 2 }) + '/5'
    : 'Chưa có';
const closeRate = (m: Values) => ratio(val(m, 'won'), val(m, 'won') + val(m, 'lost'));
const reviewMark = (r: Review) =>
  ((r.communication + r.resolution + r.reliability) / 3).toLocaleString('vi-VN', {
    maximumFractionDigits: 2,
  }) + '/5';
const message = (e: unknown) => (e instanceof ApiClientError ? e.serverMessage : 'Không tải được dữ liệu.');

const scoreNames = ['Cần cải thiện nhiều', 'Cần cải thiện', 'Đạt yêu cầu', 'Tốt', 'Xuất sắc'];

function ReviewCard({ review: r }: { review: Review }) {
  return (
    <div className={css.review}>
      <div className={css.bar}>
        <strong>
          {reviewMark(r)} · {r.author}
        </strong>
        <span>{displayDate(r.created_at)}</span>
      </div>
      <div className={css.criteria}>
        {Object.entries(criteria).map(([k, title]) => (
          <span key={k}>
            {title} <b>{r[k as keyof typeof criteria]}/5</b>
          </span>
        ))}
      </div>
      <p>{r.comment}</p>
      <p>
        <strong>Mục tiêu tiếp theo</strong>
        <br />
        {r.goal}
      </p>
      <small>
        {r.acknowledged_at ? 'Đã đọc · ' + displayDate(r.acknowledged_at) : 'Chưa xác nhận đã đọc'}
      </small>
    </div>
  );
}

function Appraisal({
  person,
  month,
  manager,
  reload,
}: {
  person: Staff;
  month: string;
  manager: boolean;
  reload: () => void;
}) {
  const [last, ...history] = person.reviews;
  const [editing, setEditing] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    const fields = new FormData(e.currentTarget);
    const scores = Object.fromEntries(Object.keys(criteria).map((k) => [k, Number(fields.get(k))]));
    setBusy(true);
    setError('');
    try {
      await apiClient.post(endpoint + '/reviews', {
        staff: person.staff,
        month,
        revision: last?.revision ?? 0,
        ...(manager
          ? { action: 'publish', ...scores, comment: fields.get('comment'), goal: fields.get('goal') }
          : { action: 'acknowledge' }),
      });
      setEditing(false);
      reload();
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }
  if (manager && !person.can_review && !last) return null;
  return (
    <section className={css.box} aria-label="Đánh giá tháng">
      <div className={css.bar}>
        <h3>
          Đánh giá {month.slice(5)}/{month.slice(0, 4)} · {person.name}
        </h3>
        {person.can_review && !editing && (
          <button className={css.primary} onClick={() => setEditing(true)}>
            {last ? 'Cập nhật đánh giá' : 'Viết đánh giá'}
          </button>
        )}
      </div>
      {last && !editing ? (
        <ReviewCard review={last} />
      ) : (
        !editing && <p>Chưa có nhận xét của quản lý trong tháng này.</p>
      )}
      <form onSubmit={submit}>
        {editing && (
          <fieldset disabled={busy} className={css.editor}>
            <div className={css.criteria}>
              {Object.entries(criteria).map(([key, title]) => (
                <label key={key}>
                  {title}
                  <select name={key} required defaultValue={last?.[key as keyof typeof criteria] ?? ''}>
                    <option value="" disabled>
                      Chọn điểm
                    </option>
                    {scoreNames.map((name, i) => (
                      <option key={name} value={i + 1}>
                        {i + 1} · {name}
                      </option>
                    ))}
                  </select>
                </label>
              ))}
            </div>
            <label>
              Nhận xét và ví dụ thực tế
              <textarea name="comment" required maxLength={1000} defaultValue={last?.comment} rows={3} />
            </label>
            <label>
              Mục tiêu tiếp theo
              <textarea name="goal" required maxLength={500} defaultValue={last?.goal} rows={2} />
            </label>
            <div className={css.bar}>
              <button
                type="button"
                onClick={() => {
                  setEditing(false);
                  setError('');
                }}
              >
                Hủy
              </button>
              <button className={css.primary}>Gửi đánh giá cho nhân viên</button>
            </div>
          </fieldset>
        )}
        {!manager && last && !last.acknowledged_at && (
          <button disabled={busy} className={css.primary}>
            Xác nhận đã đọc
          </button>
        )}
        {error && <p role="alert">{error}</p>}
      </form>
      {!!history.length && (
        <details>
          <summary>Phiên bản trước ({history.length})</summary>
          {history.map((r) => (
            <ReviewCard key={r.revision} review={r} />
          ))}
        </details>
      )}
    </section>
  );
}

function Drilldown({
  month,
  person,
  metric,
  close,
}: {
  month: string;
  person?: Staff;
  metric: Key;
  close: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [page, setPage] = useState(1),
    [error, setError] = useState('');
  const [data, setData] = useState<{ items: RecordItem[]; more: boolean }>();
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  useEffect(() => {
    let active = true;
    setError('');
    setData(undefined);
    const query = new URLSearchParams({ month, metric, page: String(page) });
    if (person) query.set('staff', String(person.staff));
    apiClient
      .get<{ items: RecordItem[]; more: boolean }>(endpoint + '?' + query)
      .then((r) => {
        if (active) setData(r);
      })
      .catch((e) => {
        if (active) setError(message(e));
      });
    return () => {
      active = false;
    };
  }, [month, person, metric, page]);
  return (
    <dialog className={css.dialog} ref={ref} onClose={close} aria-label="Phiếu đối chiếu">
      <header className={css.bar}>
        <div>
          <h3>{labels[metric]}</h3>
          <small>
            {person?.name ?? 'Toàn nhóm'} ·{' '}
            {['pending', 'active', 'overdue', 'callback'].includes(metric) ? 'Hiện tại' : month}
          </small>
        </div>
        <button aria-label="Đóng" onClick={() => ref.current?.close()}>
          <X className="h-4 w-4" />
        </button>
      </header>
      {error ? (
        <p role="alert">{error}</p>
      ) : !data ? (
        <p>Đang tải…</p>
      ) : (
        <>
          {!data.items.length && <p>Không có phiếu.</p>}
          {data.items.map((r) => (
            <Link className={css.detail} key={r.source + r.id} href={'/' + r.source + 's/' + r.id}>
              <div className={css.bar}>
                <strong>
                  {r.full_name} · {r.order_ref || (r.source === 'contact' ? 'Liên hệ' : 'Báo giá')}
                </strong>
                <CareStage
                  stage={
                    r.stage
                      ? stageKey(r.stage, undefined, r.paid_at)
                      : r.status === 'done'
                        ? 'done'
                        : r.staff
                          ? 'assigned'
                          : 'unassigned'
                  }
                />
              </div>
              {['rated', 'low'].includes(metric) && (
                <p>
                  {r.score}/5 · {r.feedback}
                </p>
              )}
              {['paid', 'earned', 'pending'].includes(metric) && (
                <p>
                  Hoa hồng ·{' '}
                  {amount(
                    Number(
                      metric === 'paid' ? r.paid_value : metric === 'pending' ? r.due_value : r.earnings,
                    ),
                  )}
                </p>
              )}
              {['won', 'legacy'].includes(metric) && (
                <p>
                  {amount(Number(r.amount))} · {r.tax_amount == null ? 'Chưa tách thuế' : 'Trước thuế'}
                </p>
              )}
              {metric === 'revenue' && <p>{amount(Number(r.turnover))}</p>}
              {[
                'tax',
                'goods',
                'reduction',
                'refunded',
                'extra_paid',
                'offset_value',
                'refund_due',
                'variance',
              ].includes(metric) && (
                <p>
                  {amount(
                    Number(
                      r[
                        metric as
                          | 'tax'
                          | 'goods'
                          | 'reduction'
                          | 'refunded'
                          | 'extra_paid'
                          | 'offset_value'
                          | 'refund_due'
                          | 'variance'
                      ],
                    ),
                  )}
                </p>
              )}
              {metric === 'completed' && (
                <p>
                  Đúng giờ {r.on_time}/{r.completed}
                </p>
              )}
              {metric === 'returned' && <p>{r.returned} lần trả</p>}
              {metric === 'serviced' && <p>{r.serviced} lượt hỗ trợ</p>}
              {['won', 'earned', 'revenue'].includes(metric) && r.approved_at && (
                <small>Duyệt ngày {displayDate(r.approved_at)}</small>
              )}
              {metric === 'paid' && r.paid_at && <small>Ghi phiếu chi {displayDate(r.paid_at)}</small>}
              {['low', 'rated'].includes(metric) && r.rated_at && (
                <small>Khách đánh giá {displayDate(r.rated_at)}</small>
              )}
              {r.appointment && <small>Hẹn {displayDate(r.appointment)}</small>}
            </Link>
          ))}
          {(page > 1 || data.more) && (
            <div className={css.bar}>
              <button disabled={page === 1} onClick={() => setPage(page - 1)}>
                Trang trước
              </button>
              <span>{page}</span>
              <button disabled={!data.more} onClick={() => setPage(page + 1)}>
                Trang sau
              </button>
            </div>
          )}
        </>
      )}
    </dialog>
  );
}

function HistoryChart({
  items,
  month,
  setMonth,
  metric: key,
  choose,
}: {
  items: Trend[];
  month: string;
  setMonth: (m: string) => void;
  metric: TrendMetric;
  choose: (k: TrendMetric) => void;
}) {
  const [year, number] = month.split('-').map(Number);
  const points = Array.from({ length: 6 }, (_, i) => {
    const period = new Date(Date.UTC(year, number - 6 + i, 1)).toISOString().slice(0, 7);
    const value = items.filter((row) => row.period === period).reduce((t, r) => t + Number(r[key]), 0);
    return { value, period };
  });
  const max = Math.max(1, ...points.map((p) => Math.abs(p.value)));
  return (
    <section className={css.box} aria-label="Xu hướng sáu tháng">
      <div className={css.bar}>
        <h3>Xu hướng 6 tháng</h3>
        <select
          aria-label="Chỉ số biểu đồ"
          value={key}
          onChange={(e) => choose(e.target.value as typeof key)}
        >
          <option value="received">Phiếu tiếp nhận</option>
          <option value="won">Đơn đã duyệt</option>
          <option value="revenue">{labels.revenue}</option>
        </select>
      </div>
      <div className={css.chart}>
        {points.map((p) => {
          const value = key === 'revenue' ? amount(p.value) : String(p.value);
          return (
            <button
              key={p.period}
              aria-label={p.period + ' · ' + value}
              title={value}
              aria-pressed={p.period === month}
              disabled={p.period < '2000-01'}
              onClick={() => setMonth(p.period)}
            >
              <span>
                {new Intl.NumberFormat('vi-VN', { notation: 'compact', maximumFractionDigits: 1 }).format(
                  p.value,
                )}
              </span>
              <i
                style={{
                  backgroundColor: p.value < 0 ? '#a52528' : undefined,
                  height: (Math.abs(p.value) / max) * 68 + 'px',
                }}
              />
              <small>
                {p.period.slice(-2)}/{p.period.slice(2, 4)}
              </small>
            </button>
          );
        })}
      </div>
    </section>
  );
}
type TrendMetric = 'received' | 'revenue' | 'won';
export function CareReport({ initialMonth }: { initialMonth: string }) {
  const [trendMetric, chooseMetric] = useState<TrendMetric>('received');
  const today = currentMonth();
  const [month, setMonth] = useState(() =>
      /^20\d{2}-(0[1-9]|1[0-2])$/.test(initialMonth) && initialMonth <= currentMonth()
        ? initialMonth
        : currentMonth(),
    ),
    [staff, select] = useState('');
  const [revision, reload] = useState(0),
    [data, setData] = useState<Report>();
  const [error, setError] = useState(''),
    [metric, open] = useState<Key>(),
    [exporting, setExporting] = useState(false);
  useEffect(() => {
    let active = true;
    setData(undefined);
    setError('');
    apiClient
      .get<Report>(endpoint + '?month=' + month)
      .then((r) => {
        if (active) setData(r);
      })
      .catch((e) => {
        if (active) setError(message(e));
      });
    return () => {
      active = false;
    };
  }, [month, revision]);
  useEffect(() => {
    const refresh = () => reload((x) => x + 1);
    window.addEventListener('sales-settings-changed', refresh);
    return () => window.removeEventListener('sales-settings-changed', refresh);
  }, []);
  const current = data?.manager ? data.items.find((r) => String(r.staff) === staff) : data?.items[0];
  const rows = current ? [current] : (data?.items ?? []);
  const total: Values = {};
  for (const r of rows)
    for (const key of Object.keys(r.metrics) as (keyof Values)[])
      total[key] = val(total, key) + val(r.metrics, key);
  const count = (key: keyof Values) => val(total, key);
  function tile(k: Key) {
    let value = String(count(k)),
      note = '';
    if (
      [
        'paid',
        'tax',
        'reduction',
        'goods',
        'refunded',
        'offset_value',
        'extra_paid',
        'refund_due',
        'variance',
        'revenue',
        'earned',
        'pending',
      ].includes(k)
    )
      value = amount(count(k));
    if (k === 'rated') {
      value = average(total);
      note = count('rated') + ' lượt đánh giá';
    }
    if (k === 'completed') {
      value = ratio(count('on_time'), count('completed'));
      note = count('on_time') + ' / ' + count('completed') + ' hẹn đã ghi kết quả';
    }
    if (k === 'won') note = 'Tỷ lệ chốt ' + closeRate(total);
    if (k === 'legacy' && count(k)) value += ' đơn · ' + amount(count('legacy_amount'));
    if (k === 'revenue' && count('legacy')) note = 'Đã tách riêng ' + count('legacy') + ' đơn cũ';
    return (
      <button type="button" key={k} data-metric={k} disabled={!count(k)} onClick={() => open(k)}>
        <span>
          {labels[k]}
          {(k === 'paid' || k === 'earned') && ' · ' + month.slice(5) + '/' + month.slice(0, 4)}
          {!!count(k) && <i aria-hidden="true">↗</i>}
        </span>
        <strong>{value}</strong>
        {!!note && <small>{note}</small>}
      </button>
    );
  }
  async function download() {
    setExporting(true);
    try {
      const title = 'Kết quả chăm sóc ' + month;
      await downloadExportFile({
        title,
        format: 'xlsx',
        filename: 'Song Thanh - ' + title,
        tables: [
          {
            title,
            rows: rows.map((r) => {
              const m = r.metrics;
              return {
                'Nhân viên': r.name,
                Tháng: month,
                'Tiếp nhận': val(m, 'received'),
                'Đã báo giá': val(m, 'quoted'),
                'Đơn duyệt': val(m, 'won'),
                'Không chốt': val(m, 'lost'),
                'Tỷ lệ chốt':
                  val(m, 'won') + val(m, 'lost') ? val(m, 'won') / (val(m, 'won') + val(m, 'lost')) : '—',
                'Doanh số duyệt trước thuế': val(m, 'revenue') + val(m, 'goods'),
                'Hàng trả trước thuế': val(m, 'goods'),
                'Doanh số thuần trước thuế': val(m, 'revenue'),
                'GTGT sau điều chỉnh': val(m, 'tax'),
                'Đơn cũ chưa tách thuế': val(m, 'legacy'),
                'Số tiền đơn cũ chưa tách thuế': val(m, 'legacy_amount'),
                'Hoa hồng ban đầu': val(m, 'earned') + val(m, 'reduction'),
                'Giảm hoa hồng': val(m, 'reduction'),
                'Hoa hồng sau điều chỉnh': val(m, 'earned'),
                'Đã chi': val(m, 'paid'),
                'Đã hoàn khách': val(m, 'refunded'),
                'Đối trừ đơn mới': val(m, 'offset_value'),
                'Thu thêm khi đổi': val(m, 'extra_paid'),
                'Chờ hoàn / đối trừ': val(m, 'refund_due'),
                'Chênh lệch chờ đối soát': val(m, 'variance'),
                'Tư vấn xong': val(m, 'resolved'),
                'Lần trả chứng từ': val(m, 'returned'),
                'Điểm khách': average(m),
                'Lượt đánh giá': val(m, 'rated'),
                'Điểm thấp': val(m, 'low'),
                'Hẹn đúng giờ': val(m, 'on_time'),
                'Hẹn có kết quả': val(m, 'completed'),
                'Lượt sau bán': val(m, 'serviced'),
                'Điểm quản lý': r.reviews[0] ? reviewMark(r.reviews[0]) : 'Chưa đánh giá',
                'Quá hẹn hiện tại': val(m, 'overdue'),
                'Chưa chi hiện tại': val(m, 'pending'),
              };
            }),
          },
        ],
      });
    } catch {
      setError('Không thể xuất Excel.');
    } finally {
      setExporting(false);
    }
  }
  return (
    <section className={css.report} aria-label="Kết quả chăm sóc">
      <div className={css.bar}>
        <h2>{data?.manager ? 'Hiệu quả chăm sóc' : 'Kết quả của tôi'}</h2>
        <div className={css.tools}>
          <select aria-label="Tháng báo cáo" value={month} onChange={(e) => setMonth(e.target.value)}>
            {Array.from({ length: 12 }, (_, i) => {
              const d = month.slice(0, 5) + String(i + 1).padStart(2, '0');
              return (
                <option key={d} value={d} disabled={d > today}>
                  Tháng {i + 1}
                </option>
              );
            })}
          </select>
          <select
            aria-label="Năm báo cáo"
            value={month.slice(0, 4)}
            onChange={(e) => {
              const next = e.target.value + month.slice(4);
              setMonth(next > today ? today : next);
            }}
          >
            {Array.from({ length: Number(today.slice(0, 4)) - 1999 }, (_, i) => {
              const year = Number(today.slice(0, 4)) - i;
              return (
                <option key={year} value={year}>
                  {year}
                </option>
              );
            })}
          </select>
          {data?.manager && (
            <select aria-label="Nhân viên báo cáo" value={staff} onChange={(e) => select(e.target.value)}>
              <option value="">Toàn nhóm</option>
              {data.items.map((p) => (
                <option key={p.staff} value={p.staff}>
                  {p.name}
                </option>
              ))}
            </select>
          )}
          <button onClick={() => reload((x) => x + 1)}>Làm mới</button>
          {data?.manager && <SalesSettings />}
          <button disabled={exporting || !rows.length} className={css.primary} onClick={download}>
            <Download className="h-4 w-4" />
            Xuất Excel
          </button>
        </div>
      </div>
      {error && <p role="alert">{error}</p>}
      {!!data?.warnings?.length && (
        <div className={css.expiring}>
          <SalesSettings
            setup="period"
            trigger={
              'Thuế GTGT · Xem kỳ sắp hết hạn ngày ' + data.warnings[0].ends.split('-').reverse().join('/')
            }
          />
        </div>
      )}
      {!data && !error && <p>Đang tổng hợp…</p>}
      {data && (
        <>
          <div className={css.tiles}>{(['revenue', 'won', 'rated', 'completed'] as Key[]).map(tile)}</div>
          <div className={css.strip}>{(['goods', 'tax', 'reduction', 'legacy'] as Key[]).map(tile)}</div>
          {!!(count('refunded') || count('offset_value') || count('extra_paid')) && (
            <div className={css.strip}>
              {tile('refunded')}
              {tile('offset_value')}
              {tile('extra_paid')}
            </div>
          )}
          <div className={css.finance}>
            {tile('earned')}
            {tile('paid')}
          </div>
          <div className={css.box}>
            <div className={css.bar}>
              <h3>Cần xử lý hiện tại</h3>
              <Link href="/work?care=demo">Xem đơn thử →</Link>
              <Link
                href={
                  '/work?care=aftercare' + (data.manager && current?.staff ? '&staff=' + current.staff : '')
                }
              >
                Mở danh sách sau bán →
              </Link>
            </div>
            <div className={css.strip}>
              {(['active', 'overdue', 'callback', 'pending'] as Key[]).map(tile)}
            </div>
          </div>
          {!!(count('refund_due') || count('variance')) && (
            <div className={css.finance}>
              {tile('refund_due')}
              {tile('variance')}
            </div>
          )}
          {current && (
            <Appraisal
              key={month + '-' + current.staff}
              person={current}
              month={month}
              manager={data.manager}
              reload={() => reload((x) => x + 1)}
            />
          )}
          {data.manager && !current && data.items.some((r) => r.can_review || r.reviews.length > 0) && (
            <section className={css.box}>
              <h3>Nhân viên và đánh giá tháng</h3>
              <div className={css.columns} aria-hidden="true">
                <span>Nhân viên</span>
                <span>Đơn và doanh số thuần</span>
                <span>Điểm khách</span>
                <span>Quản lý</span>
              </div>
              {data.items
                .filter((r) => r.can_review || r.reviews.length > 0)
                .map((r) => (
                  <button className={css.staff} key={r.staff} onClick={() => select(String(r.staff))}>
                    <b>{r.name}</b>
                    <span>
                      {val(r.metrics, 'won')} đơn · {amount(val(r.metrics, 'revenue'))}
                    </span>
                    <span>
                      {val(r.metrics, 'rated')
                        ? 'Khách · ' + average(r.metrics) + ' (' + val(r.metrics, 'rated') + ')'
                        : 'Chưa có đánh giá'}
                    </span>
                    <strong>
                      {r.reviews[0]
                        ? reviewMark(r.reviews[0]) +
                          (r.reviews[0].acknowledged_at ? ' · Đã đọc' : ' · Chưa đọc')
                        : r.can_review
                          ? 'Viết đánh giá'
                          : 'Xem chi tiết'}{' '}
                      →
                    </strong>
                  </button>
                ))}
            </section>
          )}
          <HistoryChart
            metric={trendMetric}
            choose={chooseMetric}
            month={month}
            setMonth={setMonth}
            items={data.trend.filter((row) => !current || row.staff === current.staff)}
          />
          <section className={css.box}>
            <h3>
              Chi tiết tháng {month.slice(5)}/{month.slice(0, 4)}
            </h3>
            <div className={css.strip}>
              {(['received', 'quoted', 'resolved', 'lost', 'returned', 'serviced', 'low'] as Key[]).map(tile)}
            </div>
            <details>
              <summary>Cách tính</summary>
              <p>
                Đơn thử được loại khỏi báo cáo. Đơn cũ chưa tách thuế vẫn tính vào số đơn và hoa hồng, giá trị
                được theo dõi riêng. Tỷ lệ chốt = đơn duyệt / (đơn duyệt + phiếu không chốt). Doanh số và hoa
                hồng theo ngày duyệt, tiền đã chi theo ngày ghi phiếu chi. Điểm khách chỉ tính lượt đã nhận.
                Đúng giờ tính theo thời điểm ghi kết quả so với lịch hẹn cuối. Số liệu theo giờ Việt Nam, loại
                phiếu lưu trữ và thư rác.
              </p>
            </details>
          </section>
        </>
      )}
      {metric && <Drilldown metric={metric} person={current} month={month} close={() => open(undefined)} />}
    </section>
  );
}

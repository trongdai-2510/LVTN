'use client';
import Link from 'next/link';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { apiClient, ApiClientError } from '@/lib/api-client';
import { downloadExportFile } from '@/lib/exportFile';
import { SalesChart, type Series } from './SalesChart';
import { useSalesReport } from './useSalesReport';
import { useSearchParams } from 'next/navigation';
import { SalesSettings } from './SalesSettings';
import { Download, X } from '@/components/icons';
import css from './careReport.module.css';
import { CareStage, stageKey } from './CareStage';

import {
  endpoint, criteria, labels, val, currentMonth, amount, average, ratio, reviewMark, closeRate, sumMetrics, awaitingAllInvoices,
  type Key, type Values, type Staff, type Report, type Review,
} from './careMetrics';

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
const displayDate = (v: string) =>
  new Date(v).toLocaleString('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh',
    dateStyle: 'medium',
    timeStyle: 'short',
  });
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
  const [editing, setEditing] = useState(person.can_review && person.reviews.length === 0),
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
      window.dispatchEvent(new Event('operations-inbox-refresh'));
      reload();
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }
  if (manager && !person.can_review && !last) return null;
  return (
    <section className={css.box} aria-label={'Đánh giá tháng ' + month}>
      <div className={css.bar}>
        <h3>
          {manager ? 'Nhận xét của quản lý' : 'Đánh giá từ quản lý'}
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
      <form onSubmit={submit} data-review-editing={editing || busy || undefined}>
        {editing && (
          <fieldset disabled={busy} className={css.editor}>
            <div className={css.scores}>
              {Object.entries(criteria).map(([key, title]) => (
                <fieldset key={key}>
                  <legend>{title}</legend>
                  <div>
                    {scoreNames.map((name, i) => (
                      <label key={name}>
                        <input type="radio" name={key} value={i + 1} required
                          defaultChecked={last?.[key as keyof typeof criteria] === i + 1}/>
                        <b>{i + 1}</b> {name}
                      </label>
                    ))}
                  </div>
                </fieldset>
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
              <button className={css.primary}>{busy ? 'Đang gửi…' : 'Gửi đánh giá cho nhân viên'}</button>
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
          {metric === 'legacy' && data.items.length > 0 && (
            <p>Đơn đã duyệt vẫn được tính hoa hồng. Doanh số thuần sẽ cập nhật khi có tiền hàng và thuế GTGT trên hóa đơn.</p>
          )}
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
                  {amount(Number(r.amount) + Number(r.tax_amount ?? 0))}
                  {metric === 'won' && (r.tax_amount == null ? ' · Chờ đối chiếu hóa đơn' : ' · Đã gồm thuế')}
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
              {['won', 'legacy', 'earned', 'revenue'].includes(metric) && r.approved_at && (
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

export function CareReport({ initialMonth, initialStaff = '', reviewMode = false, onMonthChange }: {
  initialMonth: string;
  onMonthChange?: (month: string) => void;
  initialStaff?: string;
  reviewMode?: boolean;
}) {
  const [metricKey, choose] = useState<Series>('flow');
  const today = currentMonth();
  const [month, setMonth] = useState(() =>
      /^20\d{2}-(0[1-9]|1[0-2])$/.test(initialMonth) && initialMonth <= currentMonth()
        ? initialMonth
        : currentMonth(),
    ),
    [staff, select] = useState(initialStaff);
  const [revision, reload] = useState(0);
  useEffect(() => { onMonthChange?.(month); }, [month, onMonthChange]);
  const reportRef = useRef<HTMLElement>(null);
  const { data, error, setError } = useSalesReport<Report>(month, revision, reviewMode ? 'reviews' : 'report', reportRef);
  const params = useSearchParams();
  const [metric, open] = useState<Key | undefined>(() =>
    !reviewMode && params.get('detail') === 'legacy' ? 'legacy' : undefined);
  const [exporting, setExporting] = useState(false);
  useEffect(() => {
    const refresh = () => reload((x) => x + 1);
    window.addEventListener('sales-settings-changed', refresh);
    return () => window.removeEventListener('sales-settings-changed', refresh);
  }, []);
  const roster = (data?.items ?? []).filter(r => r.can_review || r.reviews.length)
    .sort((a, b) => Number(!!a.reviews.length) - Number(!!b.reviews.length) || a.name.localeCompare(b.name, 'vi'));
  const eligible = roster.filter(p => p.can_review);
  const remaining = eligible.filter(p => !p.reviews.length).length;
  const options = reviewMode ? roster : data?.items ?? [];
  const current = data?.manager ? options.find(r => String(r.staff) === staff) : data?.items[0];
  const rows = current ? [current] : (data?.items ?? []);
  const total = sumMetrics(rows);
  const count = (key: keyof Values) => val(total, key);
  const awaitingInvoices = awaitingAllInvoices(total);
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
    const canOpen = !!count(k) || (k === 'revenue' && (!!count('goods') || count('won') > count('legacy')));
    return (
      <button type="button" key={k} data-metric={k} disabled={!canOpen} onClick={() => open(k)}>
        <span>
          {labels[k]}
          {(k === 'paid' || k === 'earned') && ' · ' + month.slice(5) + '/' + month.slice(0, 4)}
          {canOpen && <i aria-hidden="true">↗</i>}
        </span>
        <strong>{value}</strong>
        {!!note && <small>{note}</small>}
      </button>
    );
  }
  async function download() {
    setError('');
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
              const awaiting = awaitingAllInvoices(m);
              return {
                'Nhân viên': r.name,
                Tháng: month,
                'Tiếp nhận': val(m, 'received'),
                'Đã báo giá': val(m, 'quoted'),
                'Đơn duyệt': val(m, 'won'),
                'Không chốt': val(m, 'lost'),
                'Tỷ lệ chốt':
                  val(m, 'won') + val(m, 'lost') ? val(m, 'won') / (val(m, 'won') + val(m, 'lost')) : '—',
                'Giá trị đơn đã duyệt': val(m, 'approved_value'),
                'Doanh số duyệt trước thuế': awaiting ? '—' : val(m, 'revenue') + val(m, 'goods'),
                'Hàng trả trước thuế': val(m, 'goods'),
                'Doanh số thuần trước thuế': awaiting ? '—' : val(m, 'revenue'),
                'GTGT sau điều chỉnh': awaiting ? '—' : val(m, 'tax'),
                'Đơn chờ đối chiếu hóa đơn': val(m, 'legacy'),
                'Giá trị đơn chờ đối chiếu': val(m, 'legacy_amount'),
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
                'Giao tiếp với khách': r.reviews[0]?.communication ?? '',
                'Giữ đúng cam kết': r.reviews[0]?.reliability ?? '',
                'Giải quyết vấn đề': r.reviews[0]?.resolution ?? '',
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
    <section ref={reportRef} className={css.report} aria-label="Kết quả chăm sóc">
      <div className={css.bar}>
        <h2>{reviewMode ? data?.manager === false ? 'Đánh giá của tôi' : 'Đánh giá nhân viên'
          : data?.manager === false ? 'Kết quả của tôi' : 'Báo cáo kinh doanh'}</h2>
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
            <select aria-label="Nhân viên báo cáo" value={current ? staff : ''} onChange={(e) => select(e.target.value)}>
              <option value="">Toàn nhóm</option>
              {options.map((p) => (
                <option key={p.staff} value={p.staff}>
                  {p.name}
                </option>
              ))}
            </select>
          )}
          {(!reviewMode || !current || !data?.manager) && <button onClick={() => reload((x) => x + 1)}>Làm mới</button>}
          {data?.manager && !reviewMode && <SalesSettings trigger="Hoa hồng & giá" />}
          {(!reviewMode || !current) && <button disabled={exporting || !rows.length} className={css.primary} onClick={download}>
            <Download className="h-4 w-4" />
            Xuất Excel
          </button>}
        </div>
      </div>
      {error && <p role="alert">{error}</p>}
      {!reviewMode && !!data?.warnings?.length && (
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
      {data && !reviewMode && (
        <>
          <div className={css.tiles}>
            <div className={css.orderValue}>
              <span>Giá trị đơn đã duyệt</span>
              <strong>{amount(count('approved_value'))}</strong>
              <small>Trước đổi trả</small>
            </div>
            {(['won', 'rated', 'completed'] as Key[]).map(tile)}
          </div>
          <div className={css.financials}>
            <section>
              <div className={css.bar}>
                <h3>Tiền hàng và thuế</h3>
                {data.manager && <Link href="/dashboard?report=tax">Tra thuế GTGT →</Link>}
              </div>
              {!awaitingInvoices && <>{tile('revenue')}{tile('goods')}{tile('tax')}</>}
              {count('legacy') > 0 && (
                <button type="button" className={css.invoice} onClick={() => open('legacy')}>
                  <span>
                    {count('legacy')} đơn chưa tính vào doanh số thuần
                    <small>{data.manager ? 'Đối chiếu hóa đơn' : 'Xem đơn'} ↗</small>
                  </span>
                  <strong>{amount(count('legacy_amount'))}</strong>
                </button>
              )}
            </section>
            <section>
              <div className={css.bar}>
                <h3>Hoa hồng</h3>
                {(!data.manager || !current || current.can_review || current.reviews.length > 0) &&
                  <Link href={'/work?performance=' + month + '&tab=reviews' + (current && data.manager ? '&staff=' + current.staff : '')}>
                    {data.manager ? 'Đánh giá nhân viên' : 'Đánh giá của tôi'} →
                  </Link>}
              </div>
              {tile('earned')}{tile('reduction')}{tile('paid')}
            </section>
          </div>
          {!!(count('refunded') || count('offset_value') || count('extra_paid')) && (
            <div className={css.strip}>
              {tile('refunded')}
              {tile('offset_value')}
              {tile('extra_paid')}
            </div>
          )}

          <div className={css.box}>
            <div className={css.bar}>
              <h3>Cần xử lý hiện tại</h3>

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
          <SalesChart metric={metricKey} choose={choose}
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
      {data && reviewMode && (
        <>
          {data.manager && !current && (
            <section className={css.box}>
              <div className={css.bar}>
                <h3>{remaining ? remaining + ' nhân viên cần đánh giá' : eligible.length ? 'Đã đánh giá cả nhóm' : 'Không có nhân viên cần đánh giá'}</h3>
                <span>{eligible.length - remaining}/{eligible.length} đã gửi · {eligible.filter(p => p.reviews[0]?.acknowledged_at).length} đã đọc</span>
              </div>
              <div className={css.columns} aria-hidden="true">
                <span>Nhân viên</span><span>Kết quả chốt đơn</span><span>Khách đánh giá</span><span>Quản lý</span>
              </div>
              {roster.map(r => (
                <button className={css.staff} key={r.staff} onClick={() => select(String(r.staff))}>
                  <b>{r.name}</b>
                  <span>{val(r.metrics,'won')} đơn · {amount(val(r.metrics,'approved_value'))}</span>
                  <span>{val(r.metrics,'rated') ? average(r.metrics) + ' · ' + val(r.metrics,'rated') + ' lượt' : 'Chưa có phản hồi'}</span>
                  <strong>{r.reviews[0] ? reviewMark(r.reviews[0]) + (r.reviews[0].acknowledged_at ? ' · Đã đọc' : ' · Chưa đọc') : 'Viết đánh giá'} →</strong>
                </button>
              ))}
            </section>
          )}
          {current && <>
            <div className={css.bar}>
              <h3>{current.name} · {month.slice(5)}/{month.slice(0,4)}</h3>
              {data.manager && <button onClick={() => select('')}>Cả nhóm</button>}
            </div>
            <div className={css.reviewLayout} data-employee={!data.manager}>
              <aside className={css.evidence}>
                <h3>Kết quả trong tháng</h3>
                {(['rated','completed','won','serviced','low','lost','returned','resolved'] as Key[])
                  .filter(k => ['rated','completed','won','serviced'].includes(k) || count(k) > 0)
                  .map(tile)}
                {current.previous_goal && <p className={css.goal}><b>Mục tiêu tháng trước</b> {current.previous_goal}</p>}
              </aside>
              <Appraisal key={month + '-' + current.staff} person={current} month={month}
                manager={data.manager} reload={() => reload(x => x + 1)}/>
            </div>
          </>}
        </>
      )}
      {metric && <Drilldown metric={metric} person={current} month={month} close={() => open(undefined)} />}
    </section>
  );
}

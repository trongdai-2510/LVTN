'use client';
import { useMemo, useState } from 'react';
import Link from 'next/link';
import { ArrowRight, ChevronDown } from '@/components/icons';
import { apiClient, ApiClientError } from '@/lib/api-client';
import type { ProductGroup } from './TaxCategoryPicker';
import css from './sales.module.css';

type Rule = {
  id: number;
  name: string;
  starts: string;
  ends: string;
  rate: number;
  previous_id: number | null;
};
type Preview = {
  starts: string;
  ends: string;
  snapshot: string;
  missing: { id: string; models: string }[];
  items: { id: string; from: number; models: string; category: boolean }[];
  quotes: { id: number; source: string; request: string; total: number; next: number | null }[];
};
const fmt = (s: string) => s.split('-').reverse().join('/');
const number = (n: number) => n.toLocaleString('vi-VN');
const choices = [0, 5, 8, 10].map((n) => (
  <option key={n} value={n}>
    {n}%
  </option>
));
const endpoint = '/song-thanh/sales-settings';

export function TaxRollover({
  taxes,
  coverage,
  groups,
  today,
  busy,
  save,
  onCreate,
}: {
  onCreate: () => void;
  taxes: Rule[];
  coverage: { starts: string; covered: number; missing: number }[];
  groups: ProductGroup[];
  today: string;
  busy: boolean;
  save: (body: Record<string, unknown>) => Promise<void>;
}) {
  const copied = new Set(taxes.map((t) => t.previous_id));
  const sources = taxes.filter((t) => t.starts <= today && !copied.has(t.id));
  const periods = [...new Set(sources.map((t) => t.ends))].sort();
  const scheduled = taxes.filter((t) => t.starts > today && t.previous_id);
  const [period, setSource] = useState(periods.find((d) => d >= today) ?? periods.at(-1) ?? '');
  const [revision, setRevision] = useState<Rule>();
  const source = revision ? taxes.find(t => t.id === revision.previous_id)!.ends : period;
  const planned = new Map(scheduled.filter(t => t.starts === revision?.starts && t.ends === revision?.ends)
    .map(t => [t.previous_id, t.rate]));
  const rules = revision ? taxes.filter(t => planned.has(t.id)) : sources.filter((t) => t.ends === source);
  const [changes, setChanges] = useState<Record<number, number>>({});
  const [end, setEnd] = useState<string>();
  const [preview, setPreview] = useState<Preview>();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('all');
  const [page, setPage] = useState(0);
  const [confirm, setConfirm] = useState(false);
  const [basis, setBasis] = useState('');
  const reset = () => {
    setPreview(undefined);
    setBasis('');
    setError('');
    setConfirm(false);
    setPage(0);
    setFilter('all');
    setSearch('');
  };
  const start =
    source && source >= today ? new Date(Date.parse(source) + 86400000).toISOString().slice(0, 10) : today;
  const ends = revision?.ends ?? end ?? start.slice(0, 4) + '-12-31';
  const invalidEnd = !ends || ends < start || ends > '2099-12-31';
  const rates = Object.fromEntries(rules.map((r) => [r.id, changes[r.id] ?? r.rate]));
  const reviewReduction = rules.some(r => r.rate === 8 && changes[r.id] == null);
  const plan = { source, ends, rates, ...(revision && { revise: true, baseline: Object.fromEntries(planned) }) };
  const canSave = !revision || rules.some(r => planned.get(r.id) !== rates[r.id]);
  async function inspect() {
    reset();
    setLoading(true);
    try {
      setPreview(await apiClient.post<Preview>(endpoint, { ...plan, kind: 'period_preview' }));
    } catch (e) {
      setError(e instanceof ApiClientError ? e.serverMessage : 'Không thể xem trước kỳ thuế.');
    } finally {
      setLoading(false);
    }
  }
  const byId = useMemo(() => new Map(groups.map((g) => [g.id, g])), [groups]);
  // Preview compares periods. Confirmation compares the edit with the saved schedule.
  const original = new Map(rules.map((r) => [r.id, confirm ? planned.get(r.id) ?? r.rate : r.rate]));
  const items = preview?.items ?? [];
  const changed = (p: Preview['items'][number]) => original.get(p.from) !== rates[p.from];
  const count = items.filter(changed).length;
  const categories = items.filter((p) => p.category).length;
  const query = search.trim().toLowerCase();
  const visible = (filter === 'missing'
    ? (preview?.missing ?? []).map(p => ({ ...p, from: 0, category: false }))
    : items).filter((p) => {
    if (filter !== 'all' && filter !== 'missing' && changed(p) !== (filter === 'changed')) return false;
    const group = byId.get(p.id);
    return !query || [group?.name, group?.model_code, p.models].some((v) => v?.toLowerCase().includes(query));
  });
  const transitions = new Map<string, number>();
  if (confirm)
    for (const p of items) {
      const key = changed(p)
        ? original.get(p.from) + '% → ' + rates[p.from] + '%'
        : 'Giữ ' + rates[p.from] + '%';
      transitions.set(key, (transitions.get(key) ?? 0) + 1);
    }
  const limit = 25;
  return (
    <section className={css.roll}>
      {!preview && !revision && coverage.map(({ starts: start, covered, missing }) => (
        <details key={start} className={css.scheduled}>
          <summary>
            <span>Từ {fmt(start)} · {number(covered)} nhóm có thuế</span>
            {missing > 0 && <span className="text-amber-800">{number(missing)} nhóm chưa gán</span>}
            <span className="ml-auto">{scheduled.filter(t => t.starts === start).length} quy định</span>
            <ChevronDown className="h-4 w-4" aria-hidden="true" />
          </summary>
          {[...new Set(scheduled.filter(t => t.starts === start).map(t => t.ends))].map(until => (
            <button key={until} type="button" disabled={busy || loading} onClick={() => {
              const batch = scheduled.filter(t => t.starts === start && t.ends === until);
              reset();
              setChanges(Object.fromEntries(batch.map(t => [t.previous_id!, t.rate])));
              setRevision(batch[0]);
            }}>Xem tác động và sửa thuế đến {fmt(until)}</button>
          ))}
          {scheduled.filter(t => t.starts === start).map(t => (
            <div key={t.id} className={css.sectionTitle}>
              <span>{taxes.find(old => old.id === t.previous_id)?.name}</span>
              <b>{taxes.find(old => old.id === t.previous_id)?.rate}% → {t.rate}% · đến {fmt(t.ends)}</b>
            </div>
          ))}
        </details>
      ))}
      {!preview && (
        <div className={css.sectionTitle}>
          <h3>{revision ? 'Sửa lịch thuế' : source ? 'Chuyển kỳ thuế' : 'Thiết lập thuế GTGT'}</h3>
          {revision ? <button type="button" disabled={busy || loading} onClick={() => {
            reset();
            setRevision(undefined);
            setChanges({});
          }}>Đóng chỉnh sửa</button> : <button type="button" disabled={busy || loading} onClick={onCreate}>
            + Thêm mức thuế riêng
          </button>}
        </div>
      )}
      {source && !preview && (
        <fieldset disabled={loading || busy}>
          {revision ? <p>Từ {fmt(start)} đến {fmt(ends)} · Chỉ sửa thuế suất của kỳ sắp tới.</p> : <div className={css.row}>
            <label>
              Kỳ cũ kết thúc
              <select
                value={source}
                onChange={(e) => {
                  reset();
                  setSource(e.target.value);
                  setChanges({});
                  setEnd(undefined);
                }}
              >
                {periods.map((d) => (
                  <option key={d} value={d}>
                    {fmt(d)}
                    {d < today ? ' · Đã hết hạn' : ''}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Kỳ mới bắt đầu
              <input readOnly value={fmt(start)} />
            </label>
            <label>
              Đến hết ngày
              <span className={css.dateField}>
                <input
                  type="date"
                  min={start}
                  max="2099-12-31"
                  required
                  value={ends}
                  onChange={(e) => setEnd(e.target.value)}
                />
                {ends && <span aria-hidden="true">{fmt(ends)}</span>}
              </span>
            </label>
          </div>}
          <div className={css.rollRates}>
            <div aria-hidden="true">
              <span>Thuế kỳ cũ</span>
              <span>Quy định</span>
              <span>Thuế kỳ mới</span>
            </div>
            {[...new Set(rules.map((r) => r.rate))]
              .sort((a, b) => a - b)
              .map((rate) => {
                const subset = rules.filter((r) => r.rate === rate);
                const selected = new Set(subset.map((r) => rates[r.id]));
                return (
                  <label key={rate}>
                    <b>{rate}%</b>
                    <span>{subset.length}</span>
                    <select
                      aria-label={'Kỳ mới cho nhóm ' + rate + '%'}
                      value={rate === 8 && reviewReduction ? '' : selected.size === 1 ? rates[subset[0].id] : ''}
                      onChange={(e) =>
                        setChanges({
                          ...changes,
                          ...Object.fromEntries(subset.map((r) => [r.id, Number(e.target.value)])),
                        })
                      }
                    >
                      <option value="" disabled>
                        {rate === 8 && reviewReduction ? 'Chọn mức mới' : 'Nhiều mức'}
                      </option>
                      {choices}
                    </select>
                  </label>
                );
              })}
          </div>
          {reviewReduction && <p role="status">Chọn mức thay cho 8% khi hết thời hạn giảm thuế.</p>}
          <details>
            <summary>
              Điều chỉnh từng quy định <ChevronDown aria-hidden="true" className="h-4 w-4" />
            </summary>
            <div className={css.ruleList}>
              {rules.map((r) => (
                <label key={r.id}>
                  <span>
                    {r.name} · {r.rate}%{revision && ' → đã lên lịch ' + planned.get(r.id) + '%'}
                  </span>
                  <select
                    value={r.rate === 8 && changes[r.id] == null ? '' : rates[r.id]}
                    onChange={(e) => setChanges({ ...changes, [r.id]: Number(e.target.value) })}
                  >
                    <option value="" disabled>Chọn mức mới</option>
                    {choices}
                  </select>
                </label>
              ))}
            </div>
          </details>
          <div className={css.sectionTitle}>
            <small>Chỉ áp dụng sau khi xác nhận.</small>
            <button type="button" className={css.nextPeriod} disabled={invalidEnd || reviewReduction} onClick={inspect}>
              {loading ? 'Đang đối chiếu…' : 'Xem trước thay đổi'}{' '}
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
          {invalidEnd && <p role="alert">Chọn ngày từ {fmt(start)} đến 31/12/2099.</p>}
          {error && <p role="alert">{error}</p>}
        </fieldset>
      )}
      {preview && (
        <>
          <div className={css.sectionTitle}>
            <h3>
              {confirm ? 'Xác nhận' : 'Xem trước'} · {fmt(preview.starts)} – {fmt(preview.ends)}
            </h3>
            <div>
              <button type="button" disabled={busy} onClick={() => (confirm ? setConfirm(false) : reset())}>
                {confirm ? 'Xem lại danh sách' : 'Sửa kỳ thuế'}
              </button>
              {!confirm && canSave && (
                <button type="button" className={css.nextPeriod} onClick={() => setConfirm(true)}>
                  Tiếp tục · {number(items.length)} nhóm <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </button>
              )}
            </div>
          </div>
          {preview.missing.length > 0 && <p role="status" className={css.unclassified}>
            {number(preview.missing.length)} nhóm chưa thể báo giá từ {fmt(preview.starts)} vì thiếu thuế suất.
          </p>}
          {preview.quotes.length > 0 ? (
            <div className={css.rollQuotes}>
              <b>{preview.quotes.length} báo giá cần lập lại khi sang kỳ</b>
              {preview.quotes.map((q) => (
                <Link key={q.id} href={'/' + q.source + '/' + q.request}>
                  BG-{q.id} · {number(q.total)} đ → {q.next === null ? 'Cần kiểm tra' : number(q.next) + ' đ'}
                </Link>
              ))}
            </div>
          ) : (
            <small>Không có báo giá đã lưu cần lập lại.</small>
          )}
          {!confirm && (
            <>
              <strong>So với kỳ kết thúc ngày {fmt(source)}</strong>
              <div className={css.metrics}>
                {(
                  [
                    ['all', 'Kế thừa', items.length],
                    ['changed', 'Đổi mức', count],
                    ['same', 'Giữ mức', items.length - count],
                    ['missing', 'Thiếu thuế', preview.missing.length],
                  ] as const
                ).map(([id, title, n]) => (
                  <button
                    type="button"
                    key={id}
                    aria-pressed={filter === id}
                    onClick={() => {
                      setFilter(id);
                      setPage(0);
                    }}
                  >
                    {title} <b>{number(n)}</b>
                  </button>
                ))}
              </div>
              <small>
                {number(categories)} nhóm theo danh mục · {number(items.length - categories)} nhóm gán riêng
              </small>
              <input
                type="search"
                aria-label="Tìm trong kỳ chuyển"
                placeholder="Mã sản phẩm hoặc tên nhóm"
                value={search}
                onChange={(e) => {
                  setPage(0);
                  setSearch(e.target.value);
                }}
              />
              <div className={css.impact} key={page + filter + search}>
                {visible.slice(page * limit, (page + 1) * limit).map((p) => {
                  const g = byId.get(p.id);
                  return (
                    <div key={p.id}>
                      <span>
                        {g?.name ?? 'Nhóm mới'}
                        <small>
                          {g?.model_code || p.models || 'Chưa có mã'} ·{' '}
                          {!p.from ? 'Cần phân loại' : p.category ? 'Theo danh mục' : 'Gán riêng'}
                        </small>
                      </span>
                      {!p.from ? <b>Chưa gán</b> : <b data-change={changed(p)}>
                        {changed(p) && original.get(p.from) + '% → '}
                        {rates[p.from]}%
                      </b>}
                    </div>
                  );
                })}
                {!visible.length && <p>Không có nhóm phù hợp.</p>}
              </div>
              {visible.length > limit && (
                <div className={css.row}>
                  <small>
                    Trang {page + 1} / {Math.ceil(visible.length / limit)} · {number(visible.length)} nhóm
                  </small>
                  <div>
                    <button type="button" disabled={!page} onClick={() => setPage(page - 1)}>
                      Trước
                    </button>
                    <button
                      type="button"
                      disabled={(page + 1) * limit >= visible.length}
                      onClick={() => setPage(page + 1)}
                    >
                      Sau
                    </button>
                  </div>
                </div>
              )}
            </>
          )}
          {confirm && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!busy && basis.trim())
                  void save({
                    ...plan,
                    kind: 'period_apply',
                    snapshot: preview.snapshot,
                    basis: basis.trim(),
                  });
              }}
            >
              {revision && <strong>So với lịch đã lưu</strong>}
              <div className={css.confirmSummary}>
                {[...transitions].map(([key, n]) => (
                  <div key={key}>
                    <b>{key}</b>
                    <span>{number(n)} nhóm</span>
                  </div>
                ))}
              </div>
              <label>
                Căn cứ áp dụng kỳ mới
                <input
                  required
                  maxLength={300}
                  value={basis}
                  onChange={(e) => setBasis(e.target.value)}
                  placeholder="Số văn bản và điều khoản áp dụng"
                />
              </label>
              <label className={css.confirmRate}>
                <input required type="checkbox" />
                Tôi đã kiểm tra thuế suất và thời hạn cho toàn bộ {number(items.length)} nhóm.
              </label>
              <button type="submit" disabled={busy || !basis.trim()}>
                {busy
                  ? 'Đang lưu…'
                  : revision ? 'Cập nhật lịch thuế'
                  : preview.starts === today
                    ? 'Áp dụng hôm nay'
                    : 'Lên lịch từ ' + fmt(preview.starts)}
              </button>
            </form>
          )}
        </>
      )}
    </section>
  );
}

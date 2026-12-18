'use client';
import { useState } from 'react';
import Link from 'next/link';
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
  groups,
  today,
  busy,
  save,
}: {
  taxes: Rule[];
  groups: ProductGroup[];
  today: string;
  busy: boolean;
  save: (body: Record<string, unknown>) => Promise<void>;
}) {
  const copied = new Set(taxes.map((t) => t.previous_id));
  const sources = taxes.filter((t) => t.starts <= today && !copied.has(t.id));
  const periods = [...new Set(sources.map((t) => t.ends))].sort();
  const scheduled = taxes.filter((t) => t.starts > today && t.previous_id);
  const [source, setSource] = useState(periods.find((d) => d >= today) ?? periods.at(-1) ?? '');
  const rules = sources.filter((t) => t.ends === source);
  const [changes, setChanges] = useState<Record<number, number>>({});
  const [end, setEnd] = useState('');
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
    setError('');
    setConfirm(false);
    setPage(0);
    setFilter('all');
    setSearch('');
  };
  const start =
    source && source >= today ? new Date(Date.parse(source) + 86400000).toISOString().slice(0, 10) : today;
  const ends = end || start.slice(0, 4) + '-12-31';
  const rates = Object.fromEntries(rules.map((r) => [r.id, changes[r.id] ?? r.rate]));
  const plan = { source, ends, rates };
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
  const byId = new Map(groups.map((g) => [g.id, g]));
  const original = new Map(rules.map((r) => [r.id, r.rate]));
  const items = preview?.items ?? [];
  const changed = items.filter((p) => original.get(p.from) !== rates[p.from]);
  const visible = (
    filter === 'changed'
      ? changed
      : filter === 'same'
        ? items.filter((p) => original.get(p.from) === rates[p.from])
        : items
  ).filter((p) =>
    [byId.get(p.id)?.name, byId.get(p.id)?.model_code, p.models].some((v) =>
      v?.toLowerCase().includes(search.trim().toLowerCase()),
    ),
  );
  const limit = 25;
  return (
    <section className={css.roll}>
      {[...new Set(scheduled.map((t) => t.starts))].map((start) => (
        <p key={start} className={css.scheduled}>
          Đã lên lịch từ {fmt(start)} · {scheduled.filter((t) => t.starts === start).length} quy định
        </p>
      ))}
      {source && !preview && (
        <fieldset disabled={loading || busy}>
          <h3>Chuyển kỳ thuế</h3>
          <div className={css.row}>
            <label>
              Kỳ kết thúc
              <select
                value={source}
                onChange={(e) => {
                  reset();
                  setSource(e.target.value);
                  setChanges({});
                  setEnd('');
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
              Áp dụng từ
              <input readOnly value={fmt(start)} />
            </label>
            <label>
              Đến hết ngày
              <input type="date" min={start} value={ends} onChange={(e) => setEnd(e.target.value)} />
            </label>
          </div>
          <div className={css.rollRates}>
            {[...new Set(rules.map((r) => r.rate))]
              .sort((a, b) => a - b)
              .map((rate) => {
                const subset = rules.filter((r) => r.rate === rate);
                const selected = new Set(subset.map((r) => rates[r.id]));
                return (
                  <label key={rate}>
                    <span>
                      Kỳ cũ <b>{rate}%</b>
                    </span>
                    →
                    <select
                      aria-label={'Kỳ mới cho nhóm ' + rate + '%'}
                      value={selected.size === 1 ? rates[subset[0].id] : ''}
                      onChange={(e) =>
                        setChanges({
                          ...changes,
                          ...Object.fromEntries(subset.map((r) => [r.id, Number(e.target.value)])),
                        })
                      }
                    >
                      <option value="" disabled>
                        Nhiều mức
                      </option>
                      {choices}
                    </select>
                  </label>
                );
              })}
          </div>
          <details>
            <summary>Điều chỉnh riêng từng quy định ({rules.length})</summary>
            <div className={css.ruleList}>
              {rules.map((r) => (
                <label key={r.id}>
                  <span>
                    {r.name} · {r.rate}%
                  </span>
                  <select
                    value={rates[r.id]}
                    onChange={(e) => setChanges({ ...changes, [r.id]: Number(e.target.value) })}
                  >
                    {choices}
                  </select>
                </label>
              ))}
            </div>
          </details>
          <small>Mức cũ chỉ dùng để xem trước. Chưa có kỳ mới, nhóm hết hạn sẽ tạm dừng báo giá.</small>
          <button type="button" className={css.nextPeriod} disabled={ends < start} onClick={inspect}>
            {loading ? 'Đang đối chiếu…' : 'Xem sản phẩm bị ảnh hưởng →'}
          </button>
          {ends < start && <p role="alert">Ngày kết thúc phải từ {fmt(start)}.</p>}
          {error && <p role="alert">{error}</p>}
        </fieldset>
      )}
      {preview && (
        <>
          <div className={css.row}>
            <h3>
              {confirm ? 'Xác nhận chuyển kỳ' : 'Xem trước'} · {fmt(start)} – {fmt(ends)}
            </h3>
            <button type="button" disabled={busy} onClick={() => (confirm ? setConfirm(false) : reset())}>
              {confirm ? 'Xem lại danh sách' : 'Sửa kỳ thuế'}
            </button>
          </div>
          <div className={css.metrics}>
            {(
              [
                ['all', 'Kế thừa', items.length],
                ['changed', 'Đổi mức', changed.length],
                ['same', 'Giữ mức', items.length - changed.length],
              ] as const
            ).map(([id, title, count]) => (
              <button
                type="button"
                key={id}
                aria-pressed={filter === id}
                disabled={confirm}
                onClick={() => {
                  setFilter(id);
                  setPage(0);
                }}
              >
                {title} <b>{number(count)}</b>
              </button>
            ))}
          </div>
          <small>
            {number(items.filter((p) => p.category).length)} nhóm theo danh mục ·{' '}
            {number(items.filter((p) => !p.category).length)} nhóm gán riêng. Nhóm chưa phân loại giữ nguyên.
          </small>
          {!confirm && (
            <>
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
                          {p.category ? 'Theo danh mục' : 'Gán riêng'}
                        </small>
                      </span>
                      <b data-change={original.get(p.from) !== rates[p.from]}>
                        {original.get(p.from)}% → {rates[p.from]}%
                      </b>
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
          <div className={css.rollQuotes}>
            <b>{preview.quotes.length} báo giá đã lưu cần lập lại</b>
            {preview.quotes.map((q) => (
              <Link key={q.id} href={'/' + q.source + '/' + q.request}>
                BG-{q.id} · {number(q.total)} đ → {q.next === null ? 'Cần kiểm tra' : number(q.next) + ' đ'} →
              </Link>
            ))}
            <small>Đơn đã chốt giữ nguyên. Bản đang nhập được tính lại khi sang kỳ.</small>
          </div>
          {confirm ? (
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
              {[...new Set(items.map((p) => original.get(p.from) + '% → ' + rates[p.from] + '%'))].map(
                (key) => (
                  <b key={key}>
                    {key} ·{' '}
                    {number(
                      items.filter((p) => original.get(p.from) + '% → ' + rates[p.from] + '%' === key).length,
                    )}{' '}
                    nhóm
                  </b>
                ),
              )}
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
                Tôi đã đối chiếu các mức thuế và thời hạn áp dụng.
              </label>
              <button type="submit" disabled={busy || !basis.trim()}>
                {start === today ? 'Áp dụng hôm nay' : 'Lên lịch từ ' + fmt(start)}
              </button>
            </form>
          ) : (
            <button type="button" className={css.nextPeriod} onClick={() => setConfirm(true)}>
              Tiếp tục xác nhận
            </button>
          )}
        </>
      )}
    </section>
  );
}

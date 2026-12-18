'use client';
import { useState, useRef, type FormEvent } from 'react';
import { apiClient, ApiClientError } from '@/lib/api-client';
import { TaxCategoryPicker, type Category, type ProductGroup } from './TaxCategoryPicker';
import css from './sales.module.css';

type Tier = { minimum: number; bp: number };
type Policy = {
  id: number;
  tiers: Tier[];
  retier: boolean;
  hold_days: number;
  discount_bp: number;
  starts_at: string;
  display_name: string;
};
export type Tax = { common: boolean; id: number; name: string; rate: number; groups: string[] };
type Data = {
  current?: number;
  categories: Category[];
  warnings: { name: string; rate: number; days: number; ends: string }[];
  history: Policy[];
  taxes: (Tax & {
    basis: string;
    starts: string;
    ends: string;
    products?: string;
    product_count: number;
    display_name: string;
  })[];
  groups: ProductGroup[];
};
const endpoint = '/song-thanh/sales-settings';
const percent = (n: number) => Math.round(n * 100);
export const money = (n: number | string) => Number(n).toLocaleString('vi-VN') + ' ₫';

export function SalesSettings({
  setup,
  trigger,
  onClose,
  requestGroups = [],
}: {
  setup?: 'commission' | 'tax' | 'period';
  trigger?: string;
  onClose?: () => void;
  requestGroups?: string[];
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [data, setData] = useState<Data>(),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false),
    [tab, select] = useState('commission'),
    [preset, setPreset] = useState(0),
    [review, setReview] = useState(false),
    [newPeriod, setNewPeriod] = useState(false),
    [query, filter] = useState(''),
    [groups, choose] = useState<string[]>([]),
    [preview, simulate] = useState(10000000),
    [tiers, setTiers] = useState<Tier[]>([]),
    [saved, message] = useState(''),
    [loaded, refresh] = useState(0);
  const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Ho_Chi_Minh' }).format(new Date());
  const commonTaxes = data?.taxes.filter((t) => !t.products && t.starts <= today && today <= t.ends) ?? [];
  const displayDate = (iso: string) => iso.split('-').reverse().join('/');
  const categories = new Map(data?.categories.map((c) => [c.id, c]));
  const pending = data?.groups.filter((g) => !g.fixed_id && !categories.get(g.category_id)?.tax_id) ?? [];
  const matchingGroups = pending.filter((g) => requestGroups.includes(g.id));
  const rule = commonTaxes.find((t) => t.id === preset);
  const results =
    tab === 'tax'
      ? pending.filter((g) =>
          review
            ? groups.includes(g.id)
            : [g.name, g.model_code, categories.get(g.category_id)?.name].some((v) =>
                v?.toLowerCase().includes(query.trim().toLowerCase()),
              ),
        )
      : [];
  const active = data?.history.find((p) => p.id === data.current);
  async function load(body?: Record<string, unknown>) {
    setBusy(true);
    setError('');
    message('');
    try {
      const d = body ? await apiClient.post<Data>(endpoint, body) : await apiClient.get<Data>(endpoint);
      setData(d);
      refresh((v) => v + 1);
      if (body) window.dispatchEvent(new Event('sales-settings-changed'));
      setTiers(d.history.find((p) => p.id === d.current)?.tiers ?? [{ minimum: 0, bp: 0 }]);
      choose([]);
      setReview(false);
      setPreset(0);
      setNewPeriod(false);
      filter('');
      if (body)
        message(
          body.kind === 'categories'
            ? 'Đã cập nhật thuế cho ' + (body.categories as unknown[]).length + ' danh mục.'
            : body.kind === 'groups'
              ? 'Đã phân loại ' + groups.length + ' nhóm ở mức ' + rule?.rate + '%.'
              : body.kind === 'tax'
                ? 'Đã lưu ' + body.name + ' · ' + body.rate + '%.'
                : 'Đã lưu chính sách hoa hồng.',
        );
    } catch (e) {
      setError(e instanceof ApiClientError ? e.serverMessage : 'Không tải được chính sách.');
    } finally {
      setBusy(false);
    }
  }
  function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    const v = Object.fromEntries(new FormData(e.currentTarget));
    if (tab === 'tax') {
      if (!rule || !groups.length) return;
      if (!review) return setReview(true);
      void load({ kind: 'groups', tax_id: preset, groups });
    } else if (tab === 'period') {
      if (newPeriod) void load({ ...v, rate: Number(v.rate), groups: [], kind: 'tax' });
    } else
      void load({
        kind: tab,
        previous: data?.current ?? 0,
        tiers,
        discount_bp: percent(Number(v.discount)),
        retier: v.method === 'retier',
        hold_days: Number(v.days),
        starts_at: v.start ? new Date(String(v.start)).toISOString() : null,
      });
  }
  const rate = tiers.reduce((n, t) => (preview >= t.minimum ? t.bp : n), 0);
  return (
    <>
      <button
        type="button"
        onClick={() => {
          select(setup ?? 'commission');
          dialog.current?.scrollTo(0, 0);
          dialog.current?.showModal();
          void load();
        }}
      >
        {trigger ??
          (setup === 'tax'
            ? 'Thiết lập thuế GTGT'
            : setup === 'commission'
              ? 'Thiết lập hoa hồng'
              : 'Chính sách kinh doanh')}
      </button>
      <dialog onClose={onClose} ref={dialog} className={css.dialog} aria-label="Chính sách kinh doanh">
        <header>
          <h2>Chính sách kinh doanh</h2>
          <button type="button" onClick={() => dialog.current?.close()}>
            Đóng
          </button>
        </header>
        <nav>
          {Object.entries({
            commission: 'Hoa hồng & giá',
            tax: 'Chưa gán thuế' + (data ? ' (' + pending.length + ')' : ''),
            categories: 'Theo danh mục',
            period: 'Kỳ thuế',
            history: 'Lịch sử',
          }).map(([k, v]) => (
            <button
              key={k}
              aria-pressed={tab === k}
              onClick={() => {
                select(k);
                setNewPeriod(false);
                setReview(false);
                message('');
                setError('');
              }}
            >
              {v}
            </button>
          ))}
        </nav>
        {data && tab === 'categories' && (
          <TaxCategoryPicker
            key={loaded}
            categories={data.categories}
            groups={data.groups}
            rules={data.taxes}
            taxes={commonTaxes}
            busy={busy}
            save={load}
          />
        )}
        {data && tab !== 'categories' && tab !== 'history' && (
          <form key={tab + data.history.length + '-' + data.taxes.length} onSubmit={save}>
            {tab === 'commission' ? (
              <>
                <h3>Hoa hồng theo giá trị từng đơn chưa thuế</h3>
                {tiers.map((t, i) => (
                  <div className={css.row} key={i + '-' + tiers.length}>
                    <label>
                      Từ (đ)
                      <input
                        type="number"
                        required
                        readOnly={!i}
                        min={0}
                        max={1e12}
                        value={t.minimum}
                        onChange={(e) =>
                          setTiers(
                            tiers.map((a, j) => (i === j ? { ...a, minimum: Number(e.target.value) } : a)),
                          )
                        }
                      />
                    </label>
                    <label>
                      Hoa hồng (%)
                      <input
                        type="number"
                        required
                        min={0}
                        step=".01"
                        max="100"
                        defaultValue={t.bp / 100}
                        onChange={(e) =>
                          setTiers(
                            tiers.map((a, j) =>
                              i === j ? { ...a, bp: percent(Number(e.target.value)) } : a,
                            ),
                          )
                        }
                      />
                    </label>
                    {i > 0 && (
                      <button type="button" onClick={() => setTiers(tiers.filter((_, j) => i !== j))}>
                        Bỏ bậc
                      </button>
                    )}
                  </div>
                ))}
                <button
                  type="button"
                  onClick={() =>
                    setTiers([...tiers, { minimum: tiers.at(-1)!.minimum + 1000000, bp: tiers.at(-1)!.bp }])
                  }
                >
                  ＋ Thêm bậc
                </button>
                <div className={css.row}>
                  <label>
                    Khi trả hàng
                    <select name="method" defaultValue={active?.retier ? 'retier' : 'keep'}>
                      <option value="keep">Giữ tỷ lệ lúc chốt</option>
                      <option value="retier">Xét lại bậc theo giá trị còn lại</option>
                    </select>
                  </label>
                  <label>
                    Chờ chi sau duyệt (ngày)
                    <input
                      required
                      type="number"
                      name="days"
                      min="0"
                      max="365"
                      defaultValue={active?.hold_days ?? 0}
                    />
                  </label>
                </div>
                <div className={css.row}>
                  <label>
                    Nhân viên được giảm tối đa (%)
                    <input
                      required
                      type="number"
                      name="discount"
                      min={0}
                      max="100"
                      step=".01"
                      defaultValue={(active?.discount_bp ?? 0) / 100}
                    />
                  </label>
                  <label>
                    Áp dụng ngay hoặc hẹn giờ
                    <input name="start" type="datetime-local" />
                  </label>
                </div>
                <div className={css.summary}>
                  <label>
                    Thử giá trị đơn (đ)
                    <input
                      type="number"
                      min={0}
                      max={1e12}
                      value={preview}
                      onChange={(e) => simulate(Number(e.target.value))}
                    />
                  </label>
                  <strong>
                    {rate / 100}% ·{' '}
                    {money(Number((BigInt(Math.trunc(preview)) * BigInt(rate) + 5000n) / 10000n))}
                  </strong>
                </div>
              </>
            ) : tab === 'tax' ? (
              <>
                <div className={css.row}>
                  <h3>
                    {review
                      ? 'Kiểm tra ' + groups.length + ' nhóm trước khi gán thuế'
                      : 'Phân loại theo mã sản phẩm'}
                  </h3>
                  {review ? (
                    <button type="button" onClick={() => setReview(false)}>
                      Sửa lựa chọn
                    </button>
                  ) : (
                    <button type="button" onClick={() => select('categories')}>
                      Gán cả danh mục →
                    </button>
                  )}
                </div>
                {!review && (
                  <>
                    <label>
                      Tìm trong {pending.length} nhóm chưa gán
                      <input
                        type="search"
                        placeholder="Mã, tên sản phẩm hoặc danh mục"
                        value={query}
                        onChange={(e) => filter(e.target.value)}
                      />
                    </label>
                    <div className={css.row}>
                      <span>Đã chọn {groups.length} nhóm</span>
                      {!!matchingGroups.length && (
                        <button type="button" onClick={() => choose(matchingGroups.map((g) => g.id))}>
                          Chọn {matchingGroups.length} nhóm trên phiếu
                        </button>
                      )}
                      {!!groups.length && (
                        <button type="button" onClick={() => choose([])}>
                          Bỏ chọn
                        </button>
                      )}
                    </div>
                  </>
                )}
                <div className={css.list}>
                  {!results.length && (
                    <p>{pending.length ? 'Không tìm thấy nhóm phù hợp.' : 'Tất cả nhóm đã có thuế.'}</p>
                  )}
                  {results.map((g) => (
                    <label key={g.id}>
                      {!review && (
                        <input
                          type="checkbox"
                          checked={groups.includes(g.id)}
                          disabled={groups.length >= 500 && !groups.includes(g.id)}
                          onChange={(e) =>
                            choose(e.target.checked ? [...groups, g.id] : groups.filter((id) => id !== g.id))
                          }
                        />
                      )}
                      <span>
                        <b>{g.model_code || 'Chưa có mã'}</b>
                        {g.model_code?.replace(/[^0-9a-z]/gi, '').toLowerCase() !==
                          g.name.replace(/[^0-9a-z]/gi, '').toLowerCase() && ' · ' + g.name}
                        <small>{categories.get(g.category_id)?.name}</small>
                      </span>
                    </label>
                  ))}
                </div>
                {review && rule ? (
                  <div className={css.summary}>
                    <b>
                      {rule.rate}% · {rule.name}
                    </b>
                    <span>Đến {displayDate(rule.ends)}</span>
                    <small>{rule.basis}</small>
                  </div>
                ) : (
                  <div className={css.presets}>
                    {commonTaxes.map((t) => (
                      <button
                        type="button"
                        key={t.id}
                        aria-pressed={preset === t.id}
                        onClick={() => setPreset(t.id)}
                      >
                        <strong>{t.rate}%</strong>
                        <span>
                          {t.name}
                          <small>Đến {displayDate(t.ends)}</small>
                        </span>
                      </button>
                    ))}
                    {!commonTaxes.length && (
                      <button type="button" onClick={() => select('period')}>
                        Thiết lập kỳ thuế
                      </button>
                    )}
                  </div>
                )}
              </>
            ) : (
              <>
                <div className={css.summary}>
                  <div>
                    <strong>Mức thuế dùng để phân loại</strong>
                    {commonTaxes.length ? (
                      commonTaxes.map((t) => (
                        <p key={t.id}>
                          {t.rate}% · {t.name} · đến hết {displayDate(t.ends)}
                        </p>
                      ))
                    ) : (
                      <p>Chưa có mức dùng chung còn hiệu lực</p>
                    )}
                  </div>
                  <button type="button" onClick={() => select('history')}>
                    Xem tất cả
                  </button>
                </div>
                {!!data.warnings.length && (
                  <div className={css.warning}>
                    {data.warnings.filter((w) => w.ends === data.warnings[0].ends).length} mục hết hạn{' '}
                    {data.warnings[0].days ? 'ngày ' + displayDate(data.warnings[0].ends) : 'hôm nay'}.
                    <button type="button" onClick={() => select('history')}>
                      Xem thời hạn
                    </button>
                  </div>
                )}
                <button type="button" aria-expanded={newPeriod} onClick={() => setNewPeriod(!newPeriod)}>
                  {newPeriod ? 'Hủy thêm mức thuế' : '+ Thêm mức thuế cho kỳ mới'}
                </button>
                {newPeriod && (
                  <>
                    <div className={css.row}>
                      <label>
                        Tên nhóm thuế
                        <input required name="name" maxLength={100} />
                      </label>
                      <label>
                        Thuế suất
                        <select name="rate" required defaultValue="">
                          <option value="">Chọn mức</option>
                          {[0, 5, 8, 10].map((n) => (
                            <option key={n} value={n}>
                              {n}%
                            </option>
                          ))}
                        </select>
                      </label>
                    </div>
                    <div className={css.row}>
                      <label>
                        Từ ngày
                        <input type="date" name="starts" defaultValue={today} required />
                      </label>
                      <label>
                        Đến hết ngày
                        <input type="date" name="ends" required />
                      </label>
                    </div>
                    <label>
                      Căn cứ áp dụng
                      <input name="basis" required maxLength={300} />
                    </label>
                  </>
                )}
              </>
            )}
            <button
              hidden={tab === 'period' && !newPeriod}
              key={review ? 'confirm' : 'preview'}
              type="submit"
              disabled={
                busy || (tab === 'period' && !newPeriod) || (tab === 'tax' && (!groups.length || !rule))
              }
            >
              {tab === 'tax'
                ? review
                  ? 'Xác nhận gán ' + rule?.rate + '% cho ' + groups.length + ' nhóm'
                  : 'Xem trước thay đổi'
                : tab === 'period'
                  ? 'Lưu mức thuế'
                  : 'Áp dụng cho các đơn mới'}
            </button>
          </form>
        )}
        {tab === 'history' && data && (
          <section>
            <h3>Hoa hồng</h3>
            {data.history.map((p) => (
              <article key={p.id}>
                <b>
                  #{p.id} · {new Date(p.starts_at).toLocaleString('vi-VN')}{' '}
                  {p.id === data.current ? ' · Đang áp dụng' : ''}
                </b>
                <p>{p.tiers.map((t) => money(t.minimum) + ' → ' + t.bp / 100 + '%').join('  ·  ')}</p>
                <small>
                  {p.display_name} · Giảm tối đa {p.discount_bp / 100}% · Chờ {p.hold_days} ngày ·{' '}
                  {p.retier ? 'Xét lại bậc' : 'Giữ tỷ lệ'}
                </small>
              </article>
            ))}
            <h3>Thuế GTGT</h3>
            {data.taxes.map((t) => (
              <article key={t.id}>
                <b>
                  {t.name} · {t.rate}%
                </b>
                <p>
                  {displayDate(t.starts)} → {displayDate(t.ends)}
                  {!t.products && ' · Dùng chung'}
                </p>
                {t.products && (
                  <details className={css.productScope}>
                    <summary>{t.product_count} nhóm sản phẩm</summary>
                    <div tabIndex={0}>{t.products}</div>
                  </details>
                )}
                <small>
                  {t.basis} · {t.display_name}
                </small>
              </article>
            ))}
          </section>
        )}
        {error && <p role="alert">{error}</p>}
        {(saved || busy) && <p role="status">{busy ? 'Đang tải…' : saved}</p>}
      </dialog>
    </>
  );
}

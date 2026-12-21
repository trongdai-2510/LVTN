'use client';
import { Fragment, useState } from 'react';
import { downloadExportFile, exportDate, type ExportTable } from '@/lib/exportFile';
import css from './sales.module.css';

export type Category = {
  id: string;
  name: string;
  parent: string;
  parent_id: string | null;
  size: number;
  exceptions: number;
  tax_id: number | null;
  revision: number | null;
  snapshot: string;
};
export type ProductGroup = {
  id: string;
  name: string;
  model_code: string | null;
  models: string[];
  category_id: string;
  fixed_id: number | null;
};
type Rule = { id: number; name: string; rate: number; ends: string };
const number = (v: number) => v.toLocaleString('vi-VN');
const normalize = (v: string) =>
  v
    .trim()
    .toLocaleLowerCase('vi')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replaceAll('đ', 'd');
const remaining = (c: Category) => (c.tax_id ? 0 : c.size - c.exceptions);

function taxCoverage(categories: Category[], groups: ProductGroup[]) {
  const byId = new Map(categories.map((c) => [c.id, c]));
  const pending = groups.filter((g) => !g.fixed_id && !byId.get(g.category_id)?.tax_id);
  return { byId, pending };
}

export function taxExportTables(categories: Category[], groups: ProductGroup[], rules: Rule[]): ExportTable[] {
  const { byId, pending } = taxCoverage(categories, groups);
  const byRule = new Map(rules.map((t) => [t.id, t]));
  return [
    ...(pending.length
      ? [
          {
            title: 'Chưa gán thuế',
            rows: pending.map((g) => ({
              'Danh mục cha': byId.get(g.category_id)?.parent,
              'Danh mục con': byId.get(g.category_id)?.name,
              'Nhóm sản phẩm': g.name,
              'Mã hàng đại diện': g.model_code,
              'Mã phân loại đối chiếu': '',
              'Thuế suất xác nhận (%)': '',
              'Căn cứ xác nhận': '',
              'ID nhóm': g.id,
            })),
          },
        ]
      : []),
    {
      title: 'Danh mục',
      rows: categories.map((c) => ({
        'Danh mục cha': c.parent,
        'Danh mục con': c.name,
        'Số nhóm sản phẩm': c.size,
        'Số nhóm có thuế riêng': c.exceptions,
        'Số nhóm chưa gán': remaining(c),
        'Mức theo danh mục': c.tax_id && byRule.has(c.tax_id) ? byRule.get(c.tax_id)!.rate / 100 : '',
        'Thuế suất đề xuất (%)': '',
        'Căn cứ xác nhận': '',
      })),
    },
    {
      title: 'Sản phẩm',
      rows: groups.map((g) => {
        const c = byId.get(g.category_id);
        const t = byRule.get(g.fixed_id ?? c?.tax_id ?? -1);
        return {
          'Danh mục': c?.parent,
          'Danh mục con': c?.name,
          'Mã hàng đại diện': g.model_code,
          'Nhóm sản phẩm': g.name,
          'Nguồn thuế': g.fixed_id ? 'Gán riêng' : t ? 'Theo danh mục' : 'Chưa gán',
          'GTGT hiện tại': t ? t.rate / 100 : '',
          'Hết hiệu lực': exportDate(t?.ends),
          'Mã phân loại đối chiếu': '',
          'Thuế suất xác nhận (%)': '',
          'Căn cứ xác nhận': '',
        };
      }),
    },
  ];
}

export function TaxCategoryPicker({
  categories,
  groups,
  rules,
  taxes,
  busy,
  save,
}: {
  categories: Category[];
  groups: ProductGroup[];
  rules: Rule[];
  taxes: Rule[];
  busy: boolean;
  save: (input: Record<string, unknown>) => void;
}) {
  const [exporting, exportBusy] = useState(false),
    [error, notify] = useState(''),
    [pendingOnly, setPendingOnly] = useState(false),
    [expanded, setExpanded] = useState('');
  const { pending } = taxCoverage(categories, groups);
  async function download() {
    exportBusy(true);
    notify('');
    const title = 'Rà soát thuế GTGT';
    try {
      await downloadExportFile({
        title,
        format: 'xlsx',
        filename: 'Song Thanh - ' + title,
        tables: taxExportTables(categories, groups, rules),
      });
    } catch {
      notify('Không xuất được bảng rà soát. Hãy thử lại.');
    } finally {
      exportBusy(false);
    }
  }
  const [parent, setParent] = useState(''),
    [query, setQuery] = useState(''),
    [rate, setRate] = useState(''),
    [checked, setChecked] = useState<string[]>([]),
    [preview, show] = useState(false);
  const parents = [...new Set(categories.map((c) => c.parent))];
  const search = normalize(query);
  const visible = categories.filter(
    (c) =>
      (!pendingOnly || remaining(c) > 0) &&
      (!parent || c.parent === parent) &&
      normalize(c.parent + ' ' + c.name).includes(search),
  );
  const selected = categories.filter((c) => checked.includes(c.id));
  const target = taxes.find((t) => String(t.id) === rate);
  const changed = selected.filter((c) => c.tax_id !== (target?.id ?? null));
  const affected = changed.reduce((n, c) => n + c.size - c.exceptions, 0);
  const kept = changed.reduce((n, c) => n + c.exceptions, 0);
  const all = visible.length > 0 && visible.every((c) => checked.includes(c.id));
  const desc = (id: number | null) => {
    const t = taxes.find((x) => x.id === id);
    return t ? t.rate + '%' : 'Chưa gán';
  };
  function toggle(ids: string[], add: boolean) {
    setChecked(add ? [...new Set([...checked, ...ids])] : checked.filter((id) => !ids.includes(id)));
  }
  return (
    <div className={css.bulk}>
      {preview ? (
        <>
          <h3>
            {target ? 'Áp dụng GTGT ' + target.rate + '%' : 'Bỏ mức theo danh mục'} · {changed.length} danh mục
          </h3>
          <div className={css.summary}>
            <div>
              <strong>{number(affected)} nhóm sản phẩm thay đổi</strong>
              <small>
                Giữ nguyên {number(kept)} nhóm có thuế riêng
                {selected.length !== changed.length
                  ? ' · Bỏ qua ' + (selected.length - changed.length) + ' danh mục đã khớp'
                  : ''}
              </small>
            </div>
            {target && <b>Đến {target.ends.split('-').reverse().join('/')}</b>}
          </div>
          <div className={css.categoryList}>
            {changed.map((c) => (
              <div key={c.id}>
                <span>
                  {c.name}
                  <small>
                    {c.parent} · {number(c.size - c.exceptions)} nhóm
                    {c.exceptions ? ' · Giữ riêng ' + c.exceptions : ''}
                  </small>
                </span>
                <b>
                  {desc(c.tax_id)} → {desc(target?.id ?? null)}
                </b>
              </div>
            ))}
          </div>
          <p>
            {target
              ? 'Áp dụng cả sản phẩm thêm sau này trong thời hạn trên.'
              : 'Nhóm chưa có thuế sẽ tạm dừng lập báo giá.'}{' '}
            Đơn đã chốt giữ nguyên. Báo giá chưa chốt có mức khác cần lập lại.
          </p>
          <div className={css.row}>
            <button type="button" disabled={busy} onClick={() => show(false)}>
              Quay lại
            </button>
            <button
              type="button"
              className={css.applyTax}
              disabled={busy}
              onClick={() =>
                save({
                  kind: 'categories',
                  tax_id: target?.id ?? null,
                  categories: changed.map(({ id, revision, snapshot, tax_id }) => ({
                    id,
                    revision,
                    snapshot,
                    tax_id,
                  })),
                })
              }
            >
              {target ? 'Xác nhận áp dụng' : 'Xác nhận bỏ mức'}
            </button>
          </div>
        </>
      ) : (
        <>
          <div className={css.row}>
            <strong>
              {number(groups.length - pending.length)} / {number(groups.length)} nhóm đã có thuế
            </strong>
            <button type="button" onClick={download} disabled={exporting}>
              {exporting ? 'Đang xuất…' : 'Xuất bảng rà soát'}
            </button>
            {!!error && <p role="alert">{error}</p>}
            <button type="button" onClick={() => setChecked([])} disabled={!checked.length}>
              Bỏ chọn ({checked.length})
            </button>
          </div>
          <div className={css.row}>
            <label>
              Danh mục cha
              <select
                value={parent}
                onChange={(e) => {
                  setParent(e.target.value);
                  setQuery('');
                }}
              >
                <option value="">Tất cả danh mục</option>
                {parents.map((p) => (
                  <option key={p}>{p}</option>
                ))}
              </select>
            </label>
            <label>
              Tìm danh mục con
              <input
                type="search"
                placeholder="Tên danh mục"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </label>
          </div>
          <div className={css.row}>
            <label className={css.pick}>
              <input
                type="checkbox"
                checked={pendingOnly}
                onChange={(e) => {
                  setPendingOnly(e.target.checked);
                  setChecked([]);
                }}
              />
              Chỉ xem danh mục còn thiếu thuế ({number(pending.length)} nhóm)
            </label>
            <label className={css.pick}>
              <input
                type="checkbox"
                checked={all}
                disabled={!visible.length}
                ref={(el) => {
                  if (el) el.indeterminate = !all && visible.some((c) => checked.includes(c.id));
                }}
                onChange={(e) =>
                  toggle(
                    visible.map((c) => c.id),
                    e.target.checked,
                  )
                }
              />
              Chọn cả {visible.length} danh mục
            </label>
          </div>
          <div className={css.categoryList}>
            {!visible.length && <p>Không tìm thấy danh mục.</p>}
            {visible.map((c) => (
              <Fragment key={c.id}>
                <div className={css.categoryRow}>
                  <label data-checked={checked.includes(c.id)}>
                    <input
                      type="checkbox"
                      checked={checked.includes(c.id)}
                      onChange={(e) => toggle([c.id], e.target.checked)}
                    />
                    <span>
                      {c.name}
                      <small>
                        {!parent && c.parent + ' · '}
                        {number(c.size)} nhóm
                        {c.exceptions ? ' · ' + number(c.exceptions) + ' nhóm có thuế riêng' : ''}
                      </small>
                    </span>
                  </label>
                  {remaining(c) ? (
                    <button
                      type="button"
                      aria-expanded={expanded === c.id}
                      aria-label={`${c.name}, ${remaining(c)} nhóm chưa gán thuế`}
                      onClick={() => setExpanded(expanded === c.id ? '' : c.id)}
                    >
                      {expanded === c.id ? 'Thu gọn' : number(remaining(c)) + ' chưa gán'}
                    </button>
                  ) : (
                    <b>{c.tax_id ? desc(c.tax_id) : c.size ? 'Đã gán riêng' : 'Trống'}</b>
                  )}
                </div>
                {expanded === c.id && (
                  <ul className={css.pendingGroups} aria-label={'Chưa gán thuế trong ' + c.name}>
                    {pending
                      .filter((g) => g.category_id === c.id)
                      .map((g) => (
                        <li key={g.id}>
                          {g.name}
                          <small>{g.model_code || 'Chưa có mã hàng'}</small>
                        </li>
                      ))}
                  </ul>
                )}
              </Fragment>
            ))}
          </div>
          <div className={css.row}>
            <label>
              Mức áp dụng
              <select value={rate} onChange={(e) => setRate(e.target.value)}>
                <option value="">Chọn thuế GTGT</option>
                {taxes.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.rate}% · {t.name} · đến {t.ends.split('-').reverse().join('/')}
                  </option>
                ))}
                <option value="clear">Bỏ mức theo danh mục</option>
              </select>
            </label>
            <button
              className={css.applyTax}
              type="button"
              disabled={!changed.length || !rate || busy}
              onClick={() => show(true)}
            >
              Xem trước{rate ? ' · ' + number(affected) + ' nhóm' : ''}
            </button>
          </div>
          {rate && checked.length > 0 && !changed.length && <small>Các danh mục đã chọn đều khớp.</small>}
        </>
      )}
    </div>
  );
}

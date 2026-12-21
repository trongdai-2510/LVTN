'use client';
import { useEffect, useMemo, useState } from 'react';
import { ChevronDown, Search } from '@/components/icons';
import { apiClient } from '@/lib/api-client';
import { SalesSettings, type SalesSettingsData } from './SalesSettings';
import css from './taxOverview.module.css';

const date = (iso: string) => iso.split('-').reverse().join('/');
const number = (value: number) => value.toLocaleString('vi-VN');
const normalize = (v: string) =>
  v
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replaceAll('đ', 'd');

export function TaxOverview({ refresh }: { refresh: number }) {
  const [data, setData] = useState<SalesSettingsData>();
  const [error, setError] = useState(false);
  const [revision, reload] = useState(0);
  const [query, search] = useState('');
  const [scope, filter] = useState('all');
  const [limit, show] = useState(15);
  useEffect(() => {
    let current = true;
    const update = () => reload((x) => x + 1);
    setError(false);
    apiClient
      .get<SalesSettingsData>('/song-thanh/sales-settings')
      .then((result) => {
        if (current) setData(result);
      })
      .catch(() => {
        if (current) setError(true);
      });
    window.addEventListener('sales-settings-changed', update);
    return () => {
      current = false;
      window.removeEventListener('sales-settings-changed', update);
    };
  }, [refresh, revision]);

  const rows = useMemo(() => {
    if (!data) return [];
    const categories = new Map(data.categories.map((c) => [c.id, c]));
    const taxes = new Map(data.taxes.map((t) => [t.id, t]));
    return data.groups
      .map((group) => {
        const category = categories.get(group.category_id);
        const id = group.fixed_id ?? category?.tax_id;
        const tax = id == null ? undefined : taxes.get(id);
        const codes = [...new Set([group.model_code, ...(group.models ?? [])].filter(Boolean))].join(' · ');
        const keywords = normalize([group.name, category?.name, codes].join(' '));
        return { group, category, tax, codes, keywords, key: tax ? String(tax.rate) : 'missing' };
      })
      .sort((a, b) => Number(!!a.tax) - Number(!!b.tax));
  }, [data]);
  if (error)
    return (
      <p role="alert">
        Chưa tải được thuế GTGT. <button onClick={() => reload((x) => x + 1)}>Thử lại</button>
      </p>
    );
  if (!data) return <p role="status">Đang tải thuế GTGT…</p>;
  const missing = rows.filter((r) => !r.tax).length;
  const rates = [...new Set(rows.flatMap((r) => (r.tax ? [r.tax.rate] : [])))].sort((a, b) => a - b);
  const filters = [
    ['all', 'Tất cả', rows.length],
    ['missing', 'Chưa gán', missing],
    ...rates.map(
      (rate) =>
        [String(rate), 'Thuế ' + rate + '%', rows.filter((r) => r.tax?.rate === rate).length] as const,
    ),
  ] as const;
  const term = normalize(query.trim());
  const matches = rows.filter((r) => (scope === 'all' || scope === r.key) && r.keywords.includes(term));
  const next = data.scheduled[0];
  return (
    <section className={css.tax} aria-label="Thuế GTGT theo sản phẩm">
      <header>
        <div>
          <h2>Thuế GTGT theo sản phẩm</h2>
          <p>
            Đã gán {number(rows.length - missing)} / {number(rows.length)} nhóm · {date(data.today)}
          </p>
        </div>
        <div className={css.actions}>
          <SalesSettings setup="categories" trigger="Gán theo danh mục" />
          <SalesSettings setup="tax" trigger="Phân loại nhóm còn thiếu" />
        </div>
      </header>
      <div className={css.schedule}>
        <span>
          {next ? (
            <>
              <b>Từ {date(next.starts)}</b> · {number(next.covered)} nhóm đã lên lịch
              {next.missing > 0 && ' · ' + number(next.missing) + ' nhóm còn thiếu'}
            </>
          ) : (
            'Chưa lên lịch kỳ tiếp theo'
          )}
        </span>
        <SalesSettings setup="period" trigger={next ? 'Xem và sửa lịch thuế' : 'Chuyển kỳ thuế'} />
      </div>
      <div className={css.toolbar}>
        <div role="group" aria-label="Lọc theo thuế suất">
          {filters.map(([key, label, n]) => (
            <button
              key={key}
              data-kind={key}
              aria-pressed={scope === key}
              onClick={() => {
                filter(key);
                show(15);
              }}
            >
              {label} <b>{number(n)}</b>
            </button>
          ))}
        </div>
        <label>
          <Search size={16} />
          <input
            type="search"
            aria-label="Tra thuế theo sản phẩm"
            placeholder="Mã, tên sản phẩm, danh mục…"
            value={query}
            onChange={(e) => {
              search(e.target.value);
              show(15);
            }}
          />
        </label>
      </div>
      {matches.slice(0, limit).map(({ group, category, tax, codes }) => (
        <details key={group.id}>
          <summary>
            <span>
              <b>{group.name}</b>
              {codes.replace(/;$/, '') !== group.name && <small>{codes || 'Chưa có mã'}</small>}
            </span>
            <span>{category?.name || 'Chưa có danh mục'}</span>
            <strong data-missing={!tax}>{tax ? tax.rate + '%' : 'Chưa gán'}</strong>
            <ChevronDown size={16} />
          </summary>
          <div className={css.detail}>
            {tax ? (
              <>
                <b>
                  {group.fixed_id ? 'Theo sản phẩm' : 'Theo danh mục'} · {date(tax.starts)} – {date(tax.ends)}
                </b>
                <p>{tax.basis}</p>
              </>
            ) : (
              <SalesSettings setup="tax" trigger="Gán thuế cho nhóm này" requestGroups={[group.id]} />
            )}
          </div>
        </details>
      ))}
      {!matches.length && (
        <p className="py-6 text-center">
          Không có nhóm phù hợp.{' '}
          <button
            onClick={() => {
              search('');
              filter('all');
            }}
          >
            Xóa bộ lọc
          </button>
        </p>
      )}
      {matches.length > limit && (
        <button className={css.more} onClick={() => show(limit + 30)}>
          Xem thêm · Còn {number(matches.length - limit)} nhóm
        </button>
      )}
    </section>
  );
}

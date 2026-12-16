'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { Search, X } from '@/components/icons';
import { apiClient } from '@/lib/api-client';
import { extractItems } from '@/features/shared/extract';
import { recordLabel, resources, type NiaRecord, type NiaResource } from './niaPresentation';
import styles from './nia.module.css';

export function NiaRecordPicker({ resource, value, onChange, disabled = false, optional = false,productGroupId }: {
  resource: NiaResource; value: NiaRecord | null; onChange: (value: NiaRecord | null) => void; disabled?: boolean; optional?: boolean;productGroupId?:string;
}) {
  const id = useId();
  const searchInput = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [items, setItems] = useState<NiaRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (value || disabled) return;
    let active = true;
    setLoading(true); setError(false);
    const timer = setTimeout(() => {
      const params = new URLSearchParams({ q: query, page_size: '12' });
      if(productGroupId)params.set('product_group_id',productGroupId);
      void apiClient.get<unknown>(`${resources[resource].endpoint}?${params}`).then((data) => {
        if (active) setItems(extractItems(data).flatMap((row) => {
          if (typeof row.id !== 'string') return [];
          const label = recordLabel(row);
          const secondary = String(row.company_name ?? row.variant_name ?? row.email ?? '');
          return [{ id: row.id, label, secondary: secondary !== label ? secondary : undefined }];
        }));
      }).catch(() => { if (active) { setItems([]); setError(true); } }).finally(() => { if (active) setLoading(false); });
    }, 200);
    return () => { active = false; clearTimeout(timer); };
  }, [resource, query, value, disabled, retry,productGroupId]);

  return <div className={styles.recordPicker}>
    <label htmlFor={id}>{resources[resource].label}{optional ? ' (tùy chọn)' : ''}</label>
    {value ? <div className={styles.selectedRecord}><div><strong>{value.label}</strong>{value.secondary && <span>{value.secondary}</span>}</div><button id={id} type="button" disabled={disabled} aria-label="Chọn mục khác" onClick={() => { onChange(null); requestAnimationFrame(() => searchInput.current?.focus()); }}><X size={17} /></button></div>
      : <><div className={styles.searchInput}><Search size={17} /><input ref={searchInput} id={id} type="search" maxLength={120} placeholder="Tìm theo tên hoặc mã…" value={query} onChange={(event) => setQuery(event.target.value)} disabled={disabled} autoComplete="off" /></div>
        <div className={styles.recordResults} aria-label={`Kết quả tìm ${resources[resource].label.toLowerCase()}`}>
          {loading ? <p role="status">Đang tìm…</p> : error ? <div role="alert"><p>Chưa tải được danh sách.</p><button type="button" onClick={() => setRetry((current) => current + 1)}>Thử lại</button></div>
            : items.length ? items.map((item) => <button key={item.id} type="button" disabled={disabled} onClick={() => onChange(item)}><strong>{item.label}</strong>{item.secondary && <span>{item.secondary}</span>}</button>) : <p>Không tìm thấy kết quả phù hợp.</p>}
        </div></>}
  </div>;
}

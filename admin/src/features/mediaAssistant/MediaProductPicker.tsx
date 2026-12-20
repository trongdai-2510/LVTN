'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { ArrowRight, Search } from '@/components/icons';
import { AdminFileThumbnail } from '@/features/website-content/AdminFileThumbnail';
import { apiClient } from '@/lib/api-client';
import { endpoints } from '@/lib/api-endpoints';
import type { ProductChoice } from './mediaAssistantTypes';
import styles from './mediaSelection.module.css';

type SearchProduct = ProductChoice & { search_match?: { field: string; value: string } | null };

export function MediaProductPicker({ label, busy, recent = [], onChoose, autoFocus = false }: {
  label: string; busy: boolean; recent?: ProductChoice[]; onChoose: (product: ProductChoice) => void; autoFocus?: boolean;
}) {
  const id = useId();
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<SearchProduct[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const generation = useRef(0);
  const resultList = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const current = ++generation.current;
    const term = query.trim();
    setResults([]); setError(''); setLoading(term.length >= 2);
    if (term.length < 2) return;
    const timer = setTimeout(() => {
      void apiClient.get<{ items: SearchProduct[] }>(`${endpoints.songThanh.productGroups}?${new URLSearchParams({ q: term, page_size: '12', deleted_scope: 'active' })}`)
        .then(data => { if (current === generation.current) setResults(data.items ?? []); })
        .catch(() => { if (current === generation.current) setError('Chưa tìm được sản phẩm. Thử lại hoặc nhập tên/mã khác.'); })
        .finally(() => { if (current === generation.current) setLoading(false); });
    }, 250);
    return () => { clearTimeout(timer); generation.current++; };
  }, [query, retry]);

  return <div className={styles.picker}>
    <label htmlFor={id}>{label}</label>
    <div className={styles.searchField}><Search size={18} aria-hidden="true" /><input id={id} type="search" autoFocus={autoFocus} disabled={busy} value={query} placeholder="Nhập tên sản phẩm hoặc mã model…" aria-describedby={`${id}-hint`}
      onChange={event => { generation.current++; setResults([]); setQuery(event.target.value); }}
      onKeyDown={event => {
        if (event.key === 'ArrowDown') { event.preventDefault(); resultList.current?.querySelector('button')?.focus(); }
        if (event.key === 'Enter') { event.preventDefault(); setRetry(value => value + 1); }
        if (event.key === 'Escape') setQuery('');
      }} /></div>
    <p id={`${id}-hint`} className={styles.pickerHint}>Gõ ít nhất 2 ký tự. Kết quả tự hiện bên dưới.</p>
    {loading && <p role="status" className={styles.pickerHint}>Đang tìm sản phẩm…</p>}
    {error && <div role="alert" className={styles.pickerError}>{error}<button type="button" disabled={busy} onClick={() => setRetry(value => value + 1)}>Thử tìm lại</button></div>}
    {!loading && !error && query.trim().length >= 2 && <div ref={resultList} className={styles.productResults} role="region" aria-label="Kết quả tìm sản phẩm">
      {results.map(product => <button key={product.id} type="button" disabled={busy} aria-label={`Chọn ${product.name}`} onClick={() => onChoose(product)}>
        <AdminFileThumbnail file={product.thumbnail_file_id ? { id: product.thumbnail_file_id, original_filename: product.name, mime_type: 'image/webp' } : null} alt="" className="h-11 w-11" emptyLabel="SP" />
        <span><strong>{product.name}</strong>{product.search_match && product.search_match.field !== 'sku' && <small>Khớp mã/tên: {product.search_match.value}</small>}</span><ArrowRight size={17} aria-hidden="true" />
      </button>)}
      {!results.length && <p>Không thấy sản phẩm phù hợp. Thử tên ngắn hơn hoặc mã model khác.</p>}
    </div>}
    {!query.trim() && recent.length > 0 && <div className={styles.recent}><span>Vừa chọn trong lượt này</span>{recent.slice(0, 3).map(product => <button type="button" key={product.id} disabled={busy} onClick={() => onChoose(product)}>Dùng lại {product.name}<ArrowRight size={15} aria-hidden="true" /></button>)}</div>}
  </div>;
}

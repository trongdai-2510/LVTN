'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { useAuthState } from '@/features/auth/useAuthState';
import { ApiClientError, apiClient } from '@/lib/api-client';
import { Button, LinkButton } from '@/components/ui/Button';
import { Checkbox } from '@/components/ui/Checkbox';
import { Pagination } from '@/components/data-table/Pagination';
import { ConfirmDialog } from '@/components/feedback/ConfirmDialog';
import { FormFeedback } from '@/components/form/FormFeedback';
import { canPublishProductRevisions, publishProductRevision } from './productRevisionActions';

type Revision = { id: string; product_group_id: string; product_name: string; model_code: string | null; author_name: string | null; submitted_at: string; is_stale: boolean; change_kind: string };
type Queue = { items: Revision[]; pagination: { page: number; page_size: number; total: number } };
const kinds: Record<string, string> = { product: 'Nội dung sản phẩm', import: 'Dữ liệu Excel', 'variant.update': 'Nội dung model', 'gallery.replace': 'Thư viện ảnh' };
const changeLabel = (item: Revision) => kinds[item.change_kind] ?? (item.change_kind?.startsWith('highlight.') ? 'Thông số nổi bật' : item.change_kind?.startsWith('attribute.') ? 'Thông số model' : 'Nội dung sản phẩm');

export function ProductRevisionQueue() {
  const auth = useAuthState();
  const allowed = canPublishProductRevisions(auth.roles, auth.permissions);
  const [data, setData] = useState<Queue | null>(null);
  const [query, setQuery] = useState(''), [search, setSearch] = useState('');
  const [page, setPage] = useState(1), [reload, setReload] = useState(0);
  const [loading, setLoading] = useState(true), [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [confirmation, setConfirmation] = useState<Revision[] | null>(null);
  const [results, setResults] = useState<Array<{ id: string; name: string; ok: boolean; message: string }>>([]);
  const running = useRef(false);
  const permissionRevision = [...auth.permissions].sort().join('|');

  useEffect(() => {
    if (!auth.hydrated || !allowed) return;
    let active = true;
    setLoading(true); setError(null); setData(null); setSelected([]);
    const params = new URLSearchParams({ page: String(page), page_size: '20', q: query });
    apiClient.get<Queue>(`/song-thanh/product-groups/revisions/pending?${params}`).then((next) => { if (active) setData(next); })
      .catch((cause) => { if (active) setError(cause); }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [auth.hydrated, allowed, permissionRevision, page, query, reload]);

  const eligible = data?.items.filter((item) => !item.is_stale) ?? [];
  const chosen = eligible.filter((item) => selected.includes(item.id));
  const competing = new Set(chosen.map((item) => item.product_group_id)).size !== chosen.length;
  function selectAll() {
    if (selected.length) { setSelected([]); return; }
    const groups = new Set<string>();
    setSelected(eligible.filter((item) => { if (groups.has(item.product_group_id)) return false; groups.add(item.product_group_id); return true; }).map((item) => item.id));
  }
  async function publish() {
    if (!confirmation || running.current) return;
    running.current = true; setBusy(true); setResults([]);
    const completed: typeof results = [];
    try {
      for (const item of confirmation) {
        try {
          await publishProductRevision(item.product_group_id, item.id);
          completed.push({ id: item.id, name: item.product_name, ok: true, message: 'Đã cập nhật' });
        } catch (cause) {
          const stale = cause instanceof ApiClientError && ['PRODUCT_REVISION_STALE', 'PRODUCT_REVISION_SOURCE_CHANGED', 'PRODUCT_REVISION_DECIDED'].includes(cause.code);
          completed.push({ id: item.id, name: item.product_name, ok: false, message: stale ? 'Dữ liệu đã đổi. Mở thay đổi để xử lý phần còn thiếu.' : cause instanceof Error ? cause.message : 'Chưa cập nhật được.' });
        }
        setResults([...completed]);
      }
    } finally { running.current = false; setBusy(false); setConfirmation(null); setSelected([]); setReload((value) => value + 1); }
  }

  if (!auth.hydrated) return <p role="status">Đang xác minh quyền…</p>;
  if (!allowed) return <p role="alert">Chỉ Super Admin có quyền áp dụng các thay đổi này lên website.</p>;
  return <section className="space-y-5">
    <header className="flex flex-wrap items-center justify-between gap-3"><div><h1 className="text-2xl font-semibold tracking-tight">Thay đổi cần xử lý</h1>{data && <p className="mt-1 text-sm text-muted-foreground">{data.pagination.total.toLocaleString('vi-VN')} bản sửa</p>}</div><LinkButton href="/product-groups" variant="secondary">Về sản phẩm</LinkButton></header>
    <FormFeedback error={error} context="module-action"/>
    {results.length > 0 && <section aria-label="Kết quả xử lý" className="rounded-lg border border-border bg-panel p-4 text-sm"><p role="status" className="font-semibold">Đã cập nhật {results.filter((item) => item.ok).length}/{results.length} bản sửa{busy ? ' · Đang xử lý…' : ''}</p><ul className="mt-2 space-y-2">{results.map((item) => <li key={item.id} className={item.ok ? 'text-text' : 'text-red-800'}>{item.name}: {item.message}</li>)}</ul></section>}
    <div className="overflow-hidden rounded-lg border border-border bg-panel">
      <form className="flex flex-wrap gap-2 border-b border-border p-4" onSubmit={(event) => { event.preventDefault(); setPage(1); setQuery(search.trim()); }}><input aria-label="Tìm bản sửa theo sản phẩm" placeholder="Tên hoặc đường dẫn sản phẩm" className="min-h-11 min-w-0 flex-1 rounded-md border border-border bg-panel px-3 text-sm" value={search} maxLength={120} disabled={busy} onChange={(event) => setSearch(event.target.value)}/><Button type="submit" variant="secondary" disabled={busy}>Tìm</Button><Button type="button" variant="ghost" disabled={busy || loading} onClick={() => setReload((value) => value + 1)}>Làm mới</Button></form>
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-3"><label className="flex min-h-11 items-center gap-3 text-sm"><Checkbox aria-label="Chọn các thay đổi có thể áp dụng" checked={selected.length > 0} indeterminate={selected.length > 0 && selected.length < eligible.length} disabled={busy || loading || !eligible.length} onChange={selectAll}/>Đã chọn {chosen.length}</label><Button type="button" disabled={busy || loading || !chosen.length || competing} onClick={() => setConfirmation(chosen)}>Áp dụng {chosen.length ? `${chosen.length} thay đổi` : 'đã chọn'}</Button></div>
      {competing && <p role="alert" className="px-4 py-3 text-sm text-amber-900">Mỗi sản phẩm chỉ chọn một thay đổi trong một lần áp dụng.</p>}
      {loading && <p role="status" className="p-6 text-sm text-muted-foreground">Đang tải bản sửa…</p>}
      {!loading && data?.items.length === 0 && <p className="p-8 text-center text-sm text-muted-foreground">Không có thay đổi chờ xử lý.</p>}
      <ul aria-label="Danh sách bản sửa">{data?.items.map((item, index) => <li key={item.id} className="grid grid-cols-[24px_minmax(0,1fr)] items-start gap-3 border-b border-border px-4 py-5 last:border-0 md:grid-cols-[24px_minmax(0,2fr)_minmax(0,1fr)_150px_120px]">
        <Checkbox aria-label={`Chọn bản sửa ${index + 1}: ${item.product_name}`} checked={selected.includes(item.id)} disabled={busy || item.is_stale} onChange={() => setSelected((ids) => ids.includes(item.id) ? ids.filter((id) => id !== item.id) : [...ids, item.id])}/>
        <div className="min-w-0"><p className="break-words text-sm font-semibold">{item.product_name}</p><p className="mt-1 text-xs text-muted-foreground">{changeLabel(item)}{item.model_code ? ` · ${item.model_code}` : ''}</p></div>
        <div className="col-start-2 text-xs leading-6 text-muted-foreground md:col-auto"><p>{item.author_name || 'Chưa có tên tác giả'}</p><time dateTime={item.submitted_at}>{new Date(item.submitted_at).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' })}</time></div>
        <p className={`col-start-2 text-sm md:col-auto ${item.is_stale ? 'text-amber-900' : 'text-muted-foreground'}`}>{item.is_stale ? 'Cần xem phần còn thiếu' : 'Chờ áp dụng'}</p>
        <Link className="col-start-2 inline-flex min-h-11 items-center text-sm font-medium text-primary hover:underline md:col-auto" href={`/product-groups/${item.product_group_id}#revision-${item.id}`}>Xem và xử lý</Link>
      </li>)}</ul>
      {data && !busy && <Pagination page={page} pageSize={20} total={data.pagination.total} onPageChange={setPage}/>}
    </div>
    <ConfirmDialog open={!!confirmation} title="Áp dụng các thay đổi đã chọn?" description={`${confirmation?.length ?? 0} bản sửa sẽ thay thế nội dung hiện tại trên website. Bản có dữ liệu thay đổi sẽ được giữ lại để đối chiếu.`} confirmLabel="Áp dụng thay đổi" tone="primary" pending={busy} onClose={() => setConfirmation(null)} onConfirm={() => void publish()}/>
  </section>;
}

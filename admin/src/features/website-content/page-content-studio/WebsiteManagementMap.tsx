'use client';
import {Pagination} from '@/components/data-table/Pagination';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { ArrowRight, ChevronDown, ExternalLink, RotateCcw } from '@/components/icons';
import { Input } from '@/components/ui/Input';
import { Button } from '@/components/ui/Button';
import { ErrorState } from '@/components/ui/ErrorState';
import { apiClient } from '@/lib/api-client';
import { useAuth } from '../websiteContentShared';
import { WEBSITE_PAGE_FAMILIES, type WebsiteManagementResult } from '../../../../../shared/websitePages.cjs';

const GROUPS = [{ type: 'fixed', title: 'Trang có sẵn' }, ...WEBSITE_PAGE_FAMILIES.map(family => ({ type: family.type, title: family.title }))];
const STATES: Record<string, string> = { published: 'Đã công bố', draft: 'Bản nháp / chưa công bố', default: 'Chưa tạo hồ sơ biên tập', structured: 'Trang ghép từ dữ liệu', active: 'Bản ghi đang hoạt động', inactive: 'Bản ghi đã tắt' };
const PUBLIC_SITE = process.env.NEXT_PUBLIC_PUBLIC_SITE_URL?.replace(/\/$/, '') || 'http://localhost:3000';

export function WebsiteManagementMap() {
  const auth = useAuth();
  const [type, setType] = useState('fixed'), [query, setQuery] = useState(''), [page, setPage] = useState(1);
  const [revision, setRevision] = useState(0), [data, setData] = useState<WebsiteManagementResult | null>(null);
  const [error, setError] = useState<unknown>(null), [loading, setLoading] = useState(true), [expanded, setExpanded] = useState('');
  const [loadedKey, setLoadedKey] = useState('');
  const key = `${type}:${query.trim()}:${page}`;
  const busy = loading || loadedKey !== key;
  useEffect(() => {
    const refresh = () => setRevision(value => value + 1);
    window.addEventListener('focus', refresh);
    return () => window.removeEventListener('focus', refresh);
  }, []);
  useEffect(() => {
    let active = true;
    setLoading(true); setError(null);
    const timer = window.setTimeout(() => {
      const params = new URLSearchParams({ type, page: String(page), page_size: '20' });
      if (query.trim()) params.set('q', query.trim());
      void apiClient.get<WebsiteManagementResult>(`/song-thanh/website-pages?${params}`)
        .then(value => { if (active) { setData(value); setLoadedKey(key); } })
        .catch(cause => { if (active) setError(cause); })
        .finally(() => { if (active) setLoading(false); });
    }, query.trim() ? 250 : 0);
    return () => { active = false; window.clearTimeout(timer); };
  }, [type, page, query, key, revision]);

  return <section className="space-y-4" aria-labelledby="website-management-title" data-website-management-map="true">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div><h2 id="website-management-title" className="text-lg font-semibold">Mỗi trang được quản lý ở đâu?</h2>
        <p className="mt-1 max-w-3xl text-sm leading-6 text-muted-foreground">Chọn một trang để xem các phần nội dung và mở đúng khu vực chỉnh sửa. Sản phẩm, bài viết và trang nội dung mới được cập nhật từ dữ liệu hiện tại, gồm cả bản nháp.</p></div>
      <Button variant="secondary" onClick={() => setRevision(value => value + 1)} disabled={loading}><RotateCcw className="mr-2 h-4 w-4" />Cập nhật danh sách</Button>
    </div>
    <div className="grid gap-3 sm:grid-cols-[minmax(180px,240px)_minmax(0,1fr)]">
      <label className="text-sm font-medium">Loại trang<select aria-label="Loại trang website" value={type} className="mt-1 min-h-11 w-full rounded-md border border-border bg-panel px-3 text-sm"
        onChange={event => { setType(event.target.value); setPage(1); setExpanded(''); }}>
        {GROUPS.map(group => <option key={group.type} value={group.type}>{group.title}</option>)}
      </select></label>
      <label className="text-sm font-medium">Tìm theo tên<Input aria-label="Tìm trang cần quản lý" className="mt-1 min-h-11" value={query} maxLength={200} placeholder="Tên trang, sản phẩm, bài viết…" onChange={event => { setQuery(event.target.value); setPage(1); }} /></label>
    </div>
    {error ? <div className="rounded-md border border-border p-4"><ErrorState error={error} context="module-load" /><Button className="mt-3" variant="secondary" onClick={() => setRevision(value => value + 1)}>Thử tải lại</Button></div>
      : busy ? <p role="status" className="py-6 text-sm text-muted-foreground">Đang đối chiếu trang và khu vực quản trị…</p>
        : <>
          <p role="status" className="text-sm text-muted-foreground">{data?.pagination.total ?? 0} trang / bản ghi · Trang {page}</p>
          <ul className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-panel" aria-label="Bản đồ quản trị các trang">
            {data?.items.map(item => <li key={item.key} className="min-w-0">
              <button type="button" className="flex min-h-16 w-full items-center justify-between gap-3 p-4 text-left hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary" aria-expanded={expanded === item.key}
                onClick={() => setExpanded(value => value === item.key ? '' : item.key)}>
                <span className="min-w-0"><span className="block break-words font-semibold">{item.title}</span><span className="mt-1 block break-all text-xs text-muted-foreground">{item.path}</span><span className="mt-1 block text-xs text-muted-foreground">{STATES[item.state] ?? item.state} · {item.sources.length} khu vực quản lý</span></span>
                <ChevronDown className="h-4 w-4 shrink-0" />
              </button>
              {expanded === item.key && <div className="space-y-4 border-t border-border bg-muted/30 p-4">
                <p className="text-sm leading-6 text-muted-foreground">{item.description}</p>
                <ul className="grid gap-3 md:grid-cols-2" aria-label={`Các phần của ${item.title}`}>
                  {item.sources.map(source => <li key={source.href + source.label} className="min-w-0 rounded-md border border-border bg-panel p-3">
                    <h3 className="text-sm font-semibold">{source.label}</h3><p className="mt-1 text-sm leading-6 text-muted-foreground">{source.detail}</p>
                    {[source.permission, ...(source.requiredPermissions ?? [])].every(permission => auth.permissions.includes(permission)) ? <Link className="mt-2 inline-flex min-h-11 items-center gap-2 text-sm font-semibold text-primary" href={source.href}>Mở quản lý<ArrowRight className="h-4 w-4" /></Link>
                      : <p className="mt-2 text-xs leading-5 text-muted-foreground">Tài khoản chưa có quyền mở khu vực này. Liên hệ quản trị viên để được cấp quyền.</p>}
                  </li>)}
                </ul>
                {item.state === 'draft' ? <p className="text-xs text-muted-foreground">Bản ghi chưa công bố; chỉnh sửa và xem trước tại khu vực quản lý trước khi mở cho khách truy cập.</p> : <a className="inline-flex min-h-11 items-center gap-2 text-sm text-primary" href={PUBLIC_SITE + item.path} target="_blank" rel="noreferrer">Mở đường dẫn website<ExternalLink className="h-4 w-4" /></a>}
              </div>}
            </li>)}
          </ul>
          {!data?.items.length && <p className="py-5 text-sm text-muted-foreground">Chưa có nội dung phù hợp. Thử nhóm khác hoặc tạo nội dung tại phân hệ tương ứng.</p>}
          <nav aria-label="Trang bản đồ quản trị"><Pagination page={page} pageSize={20} total={data?.pagination.total??0} onPageChange={setPage}/></nav>
        </>}
  </section>;
}

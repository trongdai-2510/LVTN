'use client';
import {Pagination} from '@/components/data-table/Pagination';

import { useEffect, useState } from 'react';
import { ArrowRight, Check, ChevronDown, Search } from '@/components/icons';
import { Input } from '@/components/ui/Input';
import { Modal } from '@/components/ui/Modal';
import { apiClient } from '@/lib/api-client';
import { cn } from '@/lib/cn';
import { isSafeNavigationTarget } from '@/lib/safeNavigationTarget';
import { BANNER_LEGACY_PAGE_PATHS } from './bannerPositions';
import { WEBSITE_PAGES, type WebsiteCatalogType, type WebsiteCatalogResult } from '../../../../shared/websitePages.cjs';

const GROUPS: Array<{ type: WebsiteCatalogType; title: string }> = [
  { type: 'page', title: 'Trang website' }, { type: 'product', title: 'Sản phẩm' },
  { type: 'brand', title: 'Thương hiệu' }, { type: 'service', title: 'Dịch vụ' },
  { type: 'project', title: 'Dự án' }, { type: 'news', title: 'Bài viết' },
  { type: 'category', title: 'Danh mục sản phẩm' }, { type: 'tag', title: 'Nhãn sản phẩm' }
];

export function isBannerPagePath(value: string) {
  return value === '/' || (value.length <= 512 && /^\/(?!\/)[a-z0-9%/_-]+$/i.test(value)
    && !value.split('/').some(segment => segment === '.' || segment === '..'));
}

function validCustomTarget(value: string, allowExternal: boolean) {
  if ((value.startsWith('/') || allowExternal && value.startsWith('#')) && isSafeNavigationTarget(value)) return true;
  if (!allowExternal) return false;
  try {
    const url = new URL(value);
    return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password;
  } catch { return false; }
}

export function WebsitePagePicker({ inputId, value, onChange, readOnly, error, placeholder, purpose, allowExternal = false }: {
  inputId: string; value: string; onChange: (value: string) => void; readOnly: boolean;
  error?: string; placeholder?: string; purpose: 'placement' | 'destination'; allowExternal?: boolean;
}) {
  const [open, setOpen] = useState(false), [type, setType] = useState<WebsiteCatalogType>('page');
  const [query, setQuery] = useState(''), [page, setPage] = useState(1), [retry, setRetry] = useState(0);
  const [data, setData] = useState<WebsiteCatalogResult | null>(null), [dataKey, setDataKey] = useState('');
  const [loading, setLoading] = useState(false), [failed, setFailed] = useState(false);
  const [chosen, setChosen] = useState<{ href: string; title: string } | null>(null);
  const [customOpen, setCustomOpen] = useState(false), [custom, setCustom] = useState('');
  const key = `${type}:${query.trim()}:${page}`, current = dataKey === key;
  const selectedPath = BANNER_LEGACY_PAGE_PATHS[value] ?? value;
  const fixed = WEBSITE_PAGES.find(item => item.path === selectedPath);
  const selectedTitle = chosen?.href === selectedPath ? chosen.title : fixed?.title
    ?? (selectedPath.startsWith('/') ? decodeLabel(selectedPath) : selectedPath);
  const groupTitle = GROUPS.find(group => group.type === type)!.title;
  const busy = loading || !current;

  useEffect(() => {
    if (!open) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
    };
    window.addEventListener('keydown', closeOnEscape, true);
    return () => window.removeEventListener('keydown', closeOnEscape, true);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    let active = true;
    setLoading(true); setFailed(false);
    const timer = window.setTimeout(() => {
      const params = new URLSearchParams({ type, purpose, page: String(page), page_size: '20' });
      if (query.trim()) params.set('q', query.trim());
      void apiClient.get<WebsiteCatalogResult>(`/public/website-pages?${params}`)
        .then(result => { if (active) { setData(result); setDataKey(key); } })
        .catch(() => { if (active) setFailed(true); })
        .finally(() => { if (active) setLoading(false); });
    }, query.trim() ? 250 : 0);
    return () => { active = false; window.clearTimeout(timer); };
  }, [open, type, purpose, page, query, key, retry]);

  function choose(href: string, title: string) {
    onChange(href); setChosen({ href, title }); setOpen(false);
  }
  function show() {
    setQuery(''); setPage(1); setCustomOpen(false); setCustom(''); setDataKey(''); setOpen(true);
  }

  return <>
    <button id={inputId} type="button" disabled={readOnly} aria-expanded={open} aria-haspopup="dialog" aria-invalid={Boolean(error)}
      className={cn('flex min-h-11 w-full items-center justify-between gap-3 rounded-sm border border-border bg-panel px-3 py-2 text-left text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-50', error && 'border-red-300')}
      onClick={show}>
      <span className="min-w-0 break-words">{value ? selectedTitle : placeholder ?? (purpose === 'placement' ? 'Chọn trang đặt banner' : 'Chọn trang sẽ mở khi bấm')}</span>
      <ChevronDown className="h-4 w-4 shrink-0" />
    </button>
    <Modal open={open} title={purpose === 'placement' ? 'Chọn trang đặt banner' : 'Bấm vào sẽ mở trang nào?'} onClose={() => setOpen(false)} panelClassName="sm:max-w-[720px]" bodyClassName="flex min-h-0 flex-col overflow-hidden p-0">
      <div className="flex min-h-0 flex-1 flex-col" data-website-page-picker={purpose}>
        <div className="shrink-0 space-y-3 border-b border-border px-4 py-3">
          <p className="text-sm text-muted-foreground">Chọn nhóm rồi tìm bằng tên. Nội dung đã công bố được cập nhật mỗi lần mở danh sách.</p>
          <select aria-label="Nhóm trang" className="min-h-11 w-full rounded-lg border border-border bg-panel px-3 text-sm sm:hidden" value={type} onChange={event => { setType(event.target.value as WebsiteCatalogType); setPage(1); }}>
            {GROUPS.filter(group => purpose !== 'placement' || !['category', 'tag'].includes(group.type)).map(group => <option key={group.type} value={group.type}>{group.title}</option>)}
          </select>
          <div className="hidden flex-wrap gap-2 sm:flex" role="group" aria-label="Nhóm trang">
            {GROUPS.filter(group => purpose !== 'placement' || !['category', 'tag'].includes(group.type)).map(group => <button key={group.type} type="button" aria-pressed={type === group.type}
              className={cn('min-h-11 rounded-lg border px-3 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary', type === group.type ? 'border-primary bg-blue-50 text-primary' : 'border-border text-text')}
              onClick={() => { setType(group.type); setPage(1); }}>{group.title}</button>)}
          </div>
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input aria-label={`Tìm trong ${groupTitle}`} placeholder={`Tìm ${groupTitle.toLowerCase()} bằng tên...`} data-modal-autofocus="true" className="min-h-11 pl-9" maxLength={200}
              value={query} onChange={event => { setQuery(event.target.value); setPage(1); }} />
          </div>
        </div>
        <div className="min-h-0 max-h-[440px] flex-1 overflow-y-auto overscroll-contain px-4 py-3" data-banner-page-results="true">
          {failed ? <div role="alert" className="space-y-2 py-4 text-sm"><p>Chưa tải được danh sách trang.</p><button className="min-h-11 text-primary underline" type="button" onClick={() => setRetry(previous => previous + 1)}>Thử lại</button></div>
            : busy ? <p role="status" className="py-6 text-sm text-muted-foreground">Đang tải {groupTitle.toLowerCase()}…</p>
              : <>
                <p role="status" className="mb-2 text-xs text-muted-foreground">{data?.pagination.total ?? 0} kết quả · {groupTitle}</p>
                <ul className="space-y-1" aria-label="Danh sách trang có thể chọn">
                  {data?.items.map(item => <li key={item.href}><button type="button" className={cn('flex min-h-14 w-full items-center justify-between gap-3 rounded-lg px-3 py-2 text-left text-sm hover:bg-blue-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary', selectedPath === item.href && 'bg-blue-50 text-primary')}
                    onClick={() => choose(item.href, item.title)}><span className="min-w-0 break-words font-medium">{item.title}</span>{selectedPath === item.href ? <Check className="h-4 w-4 shrink-0" /> : <ArrowRight className="h-4 w-4 shrink-0" />}</button></li>)}
                </ul>
                {!data?.items.length && <p className="py-5 text-sm text-muted-foreground">Chưa có kết quả. Thử tên khác hoặc chọn nhóm khác. Nội dung mới cần được công bố trước khi dùng trên website.</p>}
              </>}
        </div>
        <Pagination page={page} pageSize={20} total={data?.pagination.total??0} onPageChange={setPage} disabled={busy||failed}/>
        {purpose === 'destination' && <div className="shrink-0 border-t border-border px-4 py-2">
          <button type="button" className="min-h-11 text-sm text-primary" aria-expanded={customOpen} onClick={() => setCustomOpen(previous => !previous)}>{allowExternal ? 'Liên kết khác / website bên ngoài' : 'Liên kết khác'}</button>
          {customOpen && <div className="flex flex-wrap gap-2 pb-3"><Input aria-label="Liên kết tùy chọn" className="min-w-0 flex-1" placeholder={allowExternal ? 'https://...' : '/... hoặc #...'} value={custom} onChange={event => setCustom(event.target.value)} /><button type="button" className="min-h-11 rounded-lg bg-primary px-3 text-sm text-white disabled:opacity-40" disabled={!validCustomTarget(custom.trim(), allowExternal)} onClick={() => choose(custom.trim(), custom.trim())}>Dùng liên kết</button></div>}
        </div>}
      </div>
    </Modal>
  </>;
}

function decodeLabel(path: string) {
  const segment = path.split('/').filter(Boolean).at(-1) ?? path;
  try { return decodeURIComponent(segment).replace(/[-_]/g, ' '); }
  catch { return segment.replace(/[-_]/g, ' '); }
}

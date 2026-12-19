'use client';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { useAuthState } from '@/features/auth/useAuthState';
import { apiClient, ApiClientError } from '@/lib/api-client';
import { ReviewNotices } from './ReviewNotices';
import { NotificationCard } from './NotificationCard';
import {
  notificationSourceLabels,
  operationsRoot,
  canReadNotificationSource,
  type InboxPage,
  type NotificationSource,
} from './operations.types';

const defaultFilter = { state: 'all', source: '', priority: '', archived: 'false', from: '', to: '' };

export function NotificationInbox() {
  const auth = useAuthState();
  return <NotificationInboxContent key={auth.user?.id + ':' + auth.permissions.join('|')} />;
}
function NotificationInboxContent() {
  const auth = useAuthState();
  const router = useRouter(),
    params = useSearchParams(),
    requestedSource = params.get('source') ?? '';
  const key = auth.user?.id + ':' + auth.permissions.join('|');
  const [moreFilters, setMoreFilters] = useState(false);
  const [filter, setFilter] = useState({ ...defaultFilter, source: requestedSource });
  useEffect(() => {
    setFilter((previous) =>
      previous.source === requestedSource ? previous : { ...previous, source: requestedSource },
    );
  }, [requestedSource]);
  const [data, setData] = useState<InboxPage>({ items: [], unread_count: 0, next_cursor: null });
  const [loading, setLoading] = useState(true),
    [busy, setBusy] = useState(''),
    [error, setError] = useState(''),
    [notice, setNotice] = useState('');
  const [preferences, setPreferences] = useState<
    Array<{ source_module: string; event_type: string; enabled: boolean }>
  >([]);
  const generation = useRef(0),
    formId = useId();
  const available = (Object.keys(notificationSourceLabels) as NotificationSource[]).filter((source) =>
    canReadNotificationSource(auth.permissions, source),
  );
  function selectSource(source: string) {
    setFilter((previous) => ({ ...previous, source }));
    const next = new URLSearchParams(params.toString());
    if (source) next.set('source', source);
    else next.delete('source');
    router.replace(`/notifications${next.size ? '?' + next : ''}`, { scroll: false });
  }
  const filtered = Object.entries(defaultFilter).some(
    ([field, value]) => filter[field as keyof typeof filter] !== value,
  );
  const hasExtraFilters = Boolean(filter.from || filter.to || filter.archived === 'true');
  const sourceLabel = notificationSourceLabels[filter.source as NotificationSource];
  const canMarkAll =
    filter.archived === 'false' &&
    filter.state !== 'read' &&
    !filter.priority &&
    !filter.from &&
    !filter.to &&
    (!filter.source || available.includes(filter.source as NotificationSource)) &&
    data.items.some((item) => !item.read_at);
  function clearFilters() {
    setNotice('');
    setFilter(defaultFilter);
    setMoreFilters(false);
    if (requestedSource) selectSource('');
  }
  const load = useCallback(
    async (before?: string) => {
      if (!auth.hydrated || !auth.user) return;
      const current = ++generation.current;
      setLoading(true);
      setError('');
      try {
        const query = new URLSearchParams();
        for (const [key, value] of Object.entries(filter))
          if (value) query.set(key, key === 'from' || key === 'to' ? new Date(value).toISOString() : value);
        if (before) query.set('before', before);
        const next = await apiClient.get<InboxPage>(`${operationsRoot}/notifications?${query}`);
        if (current === generation.current)
          setData((previous) => (before ? { ...next, items: [...previous.items, ...next.items] } : next));
      } catch (error) {
        if (current === generation.current) {
          setData({ items: [], unread_count: 0, next_cursor: null });
          setError(
            error instanceof ApiClientError
              ? error.serverMessage
              : 'Không thể tải thông báo. Vui lòng thử lại.',
          );
        }
      } finally {
        if (current === generation.current) setLoading(false);
      }
    },
    [auth.hydrated, auth.user, filter],
  );
  useEffect(() => {
    setData({ items: [], unread_count: 0, next_cursor: null });
    void load();
    return () => {
      generation.current++;
    };
  }, [key, load]);
  useEffect(() => {
    const refresh = () => void load();
    window.addEventListener('operations-inbox-changed', refresh);
    window.addEventListener('focus', refresh);
    return () => {
      window.removeEventListener('operations-inbox-changed', refresh);
      window.removeEventListener('focus', refresh);
    };
  }, [load]);
  useEffect(() => {
    let active = true;
    setPreferences([]);
    if (auth.hydrated && auth.user)
      void apiClient
        .get<{ items: typeof preferences }>(`${operationsRoot}/preferences`)
        .then((result) => {
          if (active) setPreferences(result.items);
        })
        .catch(() => {});
    return () => {
      active = false;
    };
  }, [auth.hydrated, key]);
  async function change(id: string, body: { read?: boolean; archived?: boolean }) {
    setBusy(id);
    setError('');
    setNotice('');
    try {
      await apiClient.put(`${operationsRoot}/notifications/${id}`, body);
      await load();
      window.dispatchEvent(new Event('operations-inbox-refresh'));
      setNotice('Đã cập nhật trạng thái thông báo.');
    } catch (error) {
      setError(error instanceof ApiClientError ? error.serverMessage : 'Chưa thể lưu. Vui lòng thử lại.');
    } finally {
      setBusy('');
    }
  }
  async function markAll() {
    if (!canMarkAll || loading || busy) return;
    setBusy('all');
    setError('');
    try {
      await apiClient.post(
        `${operationsRoot}/notifications/read-all`,
        filter.source ? { source: filter.source } : {},
      );
      await load();
      window.dispatchEvent(new Event('operations-inbox-refresh'));
      setNotice('Đã cập nhật trạng thái đọc.');
    } catch (error) {
      setError(error instanceof ApiClientError ? error.serverMessage : 'Chưa thể lưu.');
    } finally {
      setBusy('');
    }
  }
  async function preference(source: NotificationSource, enabled: boolean) {
    if (source === 'account') return;
    setBusy(source);
    setError('');
    try {
      const result = await apiClient.put<{ items: typeof preferences }>(`${operationsRoot}/preferences`, {
        source_module: source,
        enabled,
      });
      setPreferences(result.items);
      setNotice('Đã lưu tùy chọn nhận thông báo.');
    } catch (error) {
      setError(error instanceof ApiClientError ? error.serverMessage : 'Chưa thể lưu tùy chọn.');
    } finally {
      setBusy('');
    }
  }
  const selectClass = 'mt-1 block min-h-10 w-full rounded-lg border border-border bg-panel px-3 text-sm';
  return (
    <section
      aria-label="Hộp thông báo"
      className="mx-auto w-full max-w-5xl space-y-4 pb-24"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Thông báo</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {data.unread_count} thông báo chưa đọc trong hộp thư
          </p>
        </div>
        <Link href="/work" className="text-sm font-medium text-primary underline">
          Mở công việc
        </Link>
      </div>
      <div className="space-y-3">
        <div className="grid gap-3 sm:grid-cols-3">
          <div className="text-sm">
            <label htmlFor={formId + '-filter0'}>Trạng thái</label>
            <select
              id={formId + '-filter0'}
              className={selectClass}
              value={filter.state}
              onChange={(e) => setFilter({ ...filter, state: e.target.value })}
            >
              <option value="all">Tất cả</option>
              <option value="unread">Chưa đọc</option>
              <option value="read">Đã đọc</option>
            </select>
          </div>
          <div className="text-sm">
            <label htmlFor={formId + '-filter1'}>Phân hệ</label>
            <select
              id={formId + '-filter1'}
              className={selectClass}
              value={filter.source}
              onChange={(e) => selectSource(e.target.value)}
            >
              <option value="">Tất cả</option>
              {filter.source && !available.includes(filter.source as NotificationSource) ? (
                <option value={filter.source} disabled>
                  Phân hệ không còn quyền xem
                </option>
              ) : null}
              {available.map((source) => (
                <option key={source} value={source}>
                  {notificationSourceLabels[source]}
                </option>
              ))}
            </select>
          </div>
          <div className="text-sm">
            <label htmlFor={formId + '-filter2'}>Mức ưu tiên</label>
            <select
              id={formId + '-filter2'}
              className={selectClass}
              value={filter.priority}
              onChange={(e) => setFilter({ ...filter, priority: e.target.value })}
            >
              <option value="">Tất cả</option>
              <option value="info">Thông tin</option>
              <option value="action_required">Cần xử lý</option>
              <option value="critical">Quan trọng</option>
            </select>
          </div>
        </div>
        <div id={formId + '-extra'} className={moreFilters ? 'grid gap-3 sm:grid-cols-3' : 'hidden'}>
          <div className="text-sm">
            <label htmlFor={formId + '-filter3'}>Hộp thư</label>
            <select
              id={formId + '-filter3'}
              className={selectClass}
              value={filter.archived}
              onChange={(e) => setFilter({ ...filter, archived: e.target.value })}
            >
              <option value="false">Hộp thư đến</option>
              <option value="true">Đã lưu trữ</option>
            </select>
          </div>
          <label className="text-sm">
            Từ ngày
            <input
              className={selectClass}
              type="datetime-local"
              value={filter.from}
              onChange={(e) => setFilter({ ...filter, from: e.target.value })}
            />
          </label>
          <label className="text-sm">
            Đến ngày
            <input
              className={selectClass}
              type="datetime-local"
              value={filter.to}
              onChange={(e) => setFilter({ ...filter, to: e.target.value })}
            />
          </label>
        </div>
        <div className="flex flex-wrap items-center gap-x-5 border-t border-border pt-2 text-sm font-medium text-primary">
          <button
            type="button"
            className="min-h-10 hover:underline"
            disabled={loading}
            onClick={() => void load()}
          >
            Làm mới
          </button>
          <button
            type="button"
            aria-controls={formId + '-extra'}
            aria-expanded={moreFilters}
            className="min-h-10 hover:underline"
            onClick={() => setMoreFilters(!moreFilters)}
          >
            {moreFilters ? 'Thu gọn' : 'Thời gian và lưu trữ'}{hasExtraFilters && ' · Đang lọc'}
          </button>
          {filtered && (
            <button type="button" className="min-h-10 hover:underline" onClick={clearFilters}>
              Xóa bộ lọc
            </button>
          )}
          {canMarkAll && (
            <button
              type="button"
              className="ml-auto min-h-10 hover:underline disabled:opacity-50"
              disabled={!!busy || loading}
              onClick={() => void markAll()}
            >
              {sourceLabel ? `Đánh dấu tất cả trong “${sourceLabel}” là đã đọc` : data.pending_reviews?.length ? 'Đánh dấu các thông báo khác là đã đọc' : 'Đánh dấu tất cả là đã đọc'}
            </button>
          )}
        </div>
      </div>
      {error ? (
        <div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">
          {error}{' '}
          <button type="button" className="underline" onClick={() => void load()}>
            Thử lại
          </button>
        </div>
      ) : null}
      {notice ? (
        <p role="status" className="text-sm text-primary">
          {notice}
        </p>
      ) : null}
      <section
        aria-label="Danh sách thông báo"
        className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-panel"
      >
        <ReviewNotices items={data.pending_reviews}/>
        {data.items.map((item) => (
          <NotificationCard
            key={item.id}
            item={item}
            busy={!!busy}
            onChange={(id, body) => void change(id, body)}
          />
        ))}
        {!data.items.length && !data.pending_reviews?.length ? (
          <p className="p-8 text-center text-sm text-muted-foreground">
            {loading
              ? 'Đang tải thông báo…'
              : error
                ? 'Chưa tải được thông báo.'
                : filtered
                  ? 'Không có thông báo khớp với bộ lọc.'
                  : 'Chưa có thông báo.'}
          </p>
        ) : null}
      </section>
      {data.next_cursor ? (
        <button
          type="button"
          disabled={loading}
          className="min-h-10 rounded-lg border border-border px-4 text-sm"
          onClick={() => void load(data.next_cursor!)}
        >
          Tải thông báo cũ hơn
        </button>
      ) : null}
      <details className="rounded-xl border border-border bg-panel p-4">
        <summary className="cursor-pointer text-sm font-semibold">Tùy chọn nhận thông báo</summary>
        <p className="my-3 text-xs text-muted-foreground">
          Thông báo bảo mật luôn bật và chỉ gửi cho chủ tài khoản.
        </p>
        <div className="flex flex-wrap gap-4">
          {available.map((source) => (
            <label key={source} className="flex min-h-11 flex-wrap items-center gap-x-2 gap-y-1 text-sm">
              <input
                type="checkbox"
                disabled={!!busy || source === 'account'}
                checked={
                  source === 'account' ||
                  preferences.find((row) => row.source_module === source && row.event_type === '*')
                    ?.enabled !== false
                }
                onChange={(e) => void preference(source, e.target.checked)}
              />
              {notificationSourceLabels[source]}
              {source === 'account' ? (
                <span className="text-xs text-muted-foreground">· Bắt buộc</span>
              ) : null}
            </label>
          ))}
        </div>
      </details>
    </section>
  );
}

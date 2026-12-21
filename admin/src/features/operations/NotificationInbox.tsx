'use client';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useAuthState } from '@/features/auth/useAuthState';
import { apiClient, ApiClientError } from '@/lib/api-client';
import { Filter, RefreshCw, ArrowRight } from '@/components/icons';
import { NotificationTabs, type InboxView } from './NotificationTabs';
import css from './notifications.module.css';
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
  const router = useRouter();
  const search = useSearchParams().toString();
  const key = auth.user?.id + ':' + auth.permissions.join('|');
  const [moreFilters, setMoreFilters] = useState(false);
  const filter = useMemo(() => {
    const params = new URLSearchParams(search);
    const result = { ...defaultFilter };
    for (const key of Object.keys(result) as (keyof typeof result)[]) {
      result[key] = params.get(key) || defaultFilter[key];
    }
    return result;
  }, [search]);
  const view: InboxView =
    filter.archived === 'true' ? 'archived' : filter.state === 'unread' ? 'unread' : 'all';
  function update(changes: Partial<typeof filter>) {
    setNotice('');
    const next = new URLSearchParams();
    for (const [name, value] of Object.entries({ ...filter, ...changes })) {
      if (value && value !== defaultFilter[name as keyof typeof filter]) next.set(name, value);
    }
    router.replace('/notifications' + (next.size ? '?' + next : ''), { scroll: false });
  }
  const [data, setData] = useState<InboxPage>({ items: [], unread_count: 0, next_cursor: null });
  const [loading, setLoading] = useState(true),
    [busy, setBusy] = useState(''),
    [error, setError] = useState(''),
    [notice, setNotice] = useState('');
  const [prefsLoaded, setPrefsLoaded] = useState(false);
  const [preferences, setPreferences] = useState<
    Array<{ source_module: string; event_type: string; enabled: boolean }>
  >([]);
  const generation = useRef(0);
  const available = (Object.keys(notificationSourceLabels) as NotificationSource[]).filter((source) =>
    canReadNotificationSource(auth.permissions, source),
  );
  const hasExtraFilters = !!(filter.priority || filter.from || filter.to || filter.state === 'read');
  const filtered = !!filter.source || hasExtraFilters;
  const sourceLabel = notificationSourceLabels[filter.source as NotificationSource];
  const canMarkAll =
    filter.archived === 'false' &&
    filter.state !== 'read' &&
    !filter.priority &&
    !filter.from &&
    !filter.to &&
    (!filter.source || available.includes(filter.source as NotificationSource)) &&
    (filter.source
      ? data.items.some((item) => !item.read_at)
      : data.unread_count > (data.pending_reviews?.length ?? 0));
  const load = useCallback(
    async (before?: string) => {
      if (!auth.hydrated || !auth.user) return;
      const current = ++generation.current;
      setLoading(true);
      setError('');
      try {
        if (filter.from && filter.to && filter.from > filter.to) {
          setData({ items: [], unread_count: 0, next_cursor: null });
          setError('Thời điểm kết thúc phải sau thời điểm bắt đầu.');
          return;
        }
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
    setPrefsLoaded(false);
    if (auth.hydrated && auth.user)
      void apiClient
        .get<{ items: typeof preferences }>(`${operationsRoot}/preferences`)
        .then((result) => {
          if (active) {
            setPreferences(result.items);
            setPrefsLoaded(true);
          }
        })
        .catch(() => {
          if (active) setError('Không tải được tùy chọn nhận thông báo.');
        });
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
      window.dispatchEvent(new Event('operations-inbox-refresh'));
      window.dispatchEvent(new Event('operations-inbox-changed'));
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
      window.dispatchEvent(new Event('operations-inbox-refresh'));
      window.dispatchEvent(new Event('operations-inbox-changed'));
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
  return (
    <section aria-label="Hộp thông báo" className={css.inbox}>
      <header className={css.heading}>
        <h1>Thông báo</h1>
        <Link href="/work?view=mine">
          Việc của tôi <ArrowRight size={16} />
        </Link>
        <button
          type="button"
          className={css.refresh}
          title="Làm mới"
          aria-label="Làm mới danh sách"
          disabled={loading}
          onClick={() => void load()}
        >
          <RefreshCw size={17} />
        </button>
      </header>
      <div className={css.list}>
        <NotificationTabs
          view={view}
          unread={data.unread_count}
          select={(v) => {
            setMoreFilters(false);
            update({
              ...defaultFilter,
              archived: String(v === 'archived'),
              state: v === 'unread' ? 'unread' : 'all',
            });
          }}
        />
        <div className={css.filters}>
          <select
            aria-label="Nguồn thông báo"
            value={filter.source}
            onChange={(e) => update({ source: e.target.value })}
          >
            <option value="">Tất cả nguồn</option>
            {filter.source && !available.includes(filter.source as NotificationSource) && (
              <option disabled value={filter.source}>
                Nguồn không khả dụng
              </option>
            )}
            {available.map((source) => (
              <option key={source} value={source}>
                {notificationSourceLabels[source]}
              </option>
            ))}
          </select>
          <button type="button" aria-expanded={moreFilters} onClick={() => setMoreFilters(!moreFilters)}>
            <Filter size={15} />
            Bộ lọc{hasExtraFilters && ' •'}
          </button>
          {filtered && (
            <button
              type="button"
              className={css.link}
              onClick={() => {
                update({
                  ...defaultFilter,
                  archived: filter.archived,
                  state: view === 'unread' ? 'unread' : 'all',
                });
                setMoreFilters(false);
              }}
            >
              Xóa bộ lọc
            </button>
          )}
          {canMarkAll && (
            <button
              type="button"
              className={css.link}
              disabled={!!busy || loading}
              onClick={() => void markAll()}
            >
              {sourceLabel
                ? 'Đánh dấu đã đọc · ' + sourceLabel
                : data.pending_reviews?.length
                  ? 'Đánh dấu đã đọc, trừ đánh giá'
                  : 'Đánh dấu tất cả đã đọc'}
            </button>
          )}
        </div>
        {moreFilters && (
          <div className={css.extra}>
            {view === 'all' && (
              <label>
                Trạng thái
                <select value={filter.state} onChange={(e) => update({ state: e.target.value })}>
                  <option value="all">Tất cả</option>
                  <option value="read">Đã đọc</option>
                </select>
              </label>
            )}
            <label>
              Ưu tiên
              <select value={filter.priority} onChange={(e) => update({ priority: e.target.value })}>
                <option value="">Tất cả</option>
                <option value="info">Thông tin</option>
                <option value="action_required">Cần xử lý</option>
                <option value="critical">Quan trọng</option>
              </select>
            </label>
            <label>
              Từ ngày
              <input
                type="datetime-local"
                value={filter.from}
                onChange={(e) => update({ from: e.target.value })}
              />
            </label>
            <label>
              Đến ngày
              <input
                type="datetime-local"
                value={filter.to}
                onChange={(e) => update({ to: e.target.value })}
              />
            </label>
          </div>
        )}
        {error && (
          <div className={css.error} role="alert">
            {error}{' '}
            <button type="button" onClick={() => void load()}>
              Thử lại
            </button>
          </div>
        )}
        <section aria-label="Danh sách thông báo" className={css.feedList} aria-busy={loading}>
          <ReviewNotices items={data.pending_reviews} />
          {data.items.map((item) => (
            <NotificationCard key={item.id} item={item} busy={!!busy} onChange={change} />
          ))}
          {!error && !data.items.length && !data.pending_reviews?.length && (
            <p className={css.empty} role="status">
              {loading
                ? 'Đang tải…'
                : filtered
                  ? 'Không có thông báo khớp với bộ lọc.'
                  : view === 'unread'
                    ? 'Bạn đã đọc hết thông báo.'
                    : view === 'archived'
                      ? 'Chưa có thông báo lưu trữ.'
                      : 'Bạn chưa có thông báo mới.'}
            </p>
          )}
        </section>
        {data.next_cursor && (
          <button
            type="button"
            className={css.more}
            disabled={loading}
            onClick={() => void load(data.next_cursor!)}
          >
            Xem thêm thông báo
          </button>
        )}
      </div>
      <details className={css.preferences}>
        <summary>Tùy chọn nhận thông báo</summary>
        <div>
          {available.map((source) => (
            <label key={source}>
              <input
                type="checkbox"
                disabled={!prefsLoaded || !!busy || source === 'account'}
                checked={
                  source === 'account' ||
                  preferences.find((row) => row.source_module === source && row.event_type === '*')
                    ?.enabled !== false
                }
                onChange={(e) => void preference(source, e.target.checked)}
              />
              {notificationSourceLabels[source]}
              {source === 'account' ? ' (bắt buộc)' : ''}
            </label>
          ))}
        </div>
        {notice && (
          <p role="status" className="px-4 pb-3 text-sm text-primary">
            {notice}
          </p>
        )}
      </details>
    </section>
  );
}

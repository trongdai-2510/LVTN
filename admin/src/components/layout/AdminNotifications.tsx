'use client';
import Link from 'next/link';
import { useCallback, useEffect, useEffectEvent, useRef, useState } from 'react';
import { BellRing, RefreshCw } from '@/components/icons';
import { apiClient, ApiClientError } from '@/lib/api-client';
import { useAuthState } from '@/features/auth/useAuthState';
import { authStore } from '@/features/auth/auth.store';
import css from '@/features/operations/notifications.module.css';
import { NotificationTabs, type InboxView } from '@/features/operations/NotificationTabs';
import { ReviewNotices } from '@/features/operations/ReviewNotices';
import { NotificationCard } from '@/features/operations/NotificationCard';
import { operationsRoot, type InboxPage } from '@/features/operations/operations.types';

export function AdminNotifications({ hydrated, permissions }: { hydrated: boolean; permissions: string[] }) {
  const auth = useAuthState();
  return (
    <NotificationsContent
      key={auth.user?.id + ':' + permissions.join('|')}
      hydrated={hydrated}
      permissions={permissions}
    />
  );
}
function NotificationsContent({ hydrated, permissions }: { hydrated: boolean; permissions: string[] }) {
  const auth = useAuthState(),
    [open, setOpen] = useState(false),
    [data, setData] = useState<InboxPage>({ items: [], unread_count: 0, next_cursor: null });
  const [loading, setLoading] = useState(true),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const root = useRef<HTMLDivElement>(null),
    button = useRef<HTMLButtonElement>(null),
    request = useRef(0);
  const [view, setView] = useState<InboxView>('all');
  const scope = view === 'archived' ? '?archived=true' : view === 'unread' ? '?state=unread' : '';
  const lastReviews = useRef<string | undefined>(undefined);
  const key = auth.user?.id + ':' + permissions.join('|');
  const load = useCallback(async () => {
    if (!hydrated || !auth.user) return;
    const current = ++request.current;
    setLoading(true);
    try {
      const next = await apiClient.get<InboxPage>(`${operationsRoot}/notifications${scope}`);
      if (current === request.current) {
        setData(next);
        setError('');
        if (view === 'archived') return;
        const stamp = JSON.stringify(next.pending_reviews ?? []);
        if (lastReviews.current !== undefined && lastReviews.current !== stamp) {
          window.dispatchEvent(new Event('care-reviews-changed'));
        }
        lastReviews.current = stamp;
      }
    } catch (error) {
      if (current === request.current) {
        setData({ items: [], unread_count: 0, next_cursor: null });
        setError(
          error instanceof ApiClientError ? error.serverMessage : 'Không thể tải thông báo. Hãy thử lại.',
        );
      }
    } finally {
      if (current === request.current) {
        setLoading(false);
      }
    }
  }, [hydrated, auth.user, view, scope]);
  useEffect(() => {
    request.current++;
    setData((prev) => ({ ...prev, items: [], pending_reviews: [] }));
    void load();
    return () => {
      request.current++;
    };
  }, [key, load]);
  const refreshInbox = useEffectEvent(() => {
    void load();
  });
  useEffect(() => {
    if (!hydrated || !auth.user) return;
    let closed = false,
      abort: AbortController | undefined,
      reconnect: ReturnType<typeof setTimeout> | undefined;
    const start = async () => {
      if (closed) return;
      abort = new AbortController();
      try {
        const token = authStore.getAccessToken();
        if (!token) return;
        const base = process.env.NEXT_PUBLIC_API_BASE_URL?.replace(/\/$/, '') || 'http://localhost:4000';
        const response = await fetch(`${base}${operationsRoot}/stream`, {
          headers: { Authorization: `Bearer ${token}`, Accept: 'text/event-stream' },
          signal: abort.signal,
        });
        if (!response.ok || !response.body) throw new Error('STREAM_UNAVAILABLE');
        const reader = response.body.getReader(),
          decoder = new TextDecoder();
        let buffer = '';
        try {
          while (!closed) {
            const chunk = await reader.read();
            if (chunk.done) break;
            buffer += decoder.decode(chunk.value, { stream: true }).replace(/\r\n/g, '\n');
            let boundary;
            while ((boundary = buffer.indexOf('\n\n')) >= 0) {
              const block = buffer.slice(0, boundary);
              buffer = buffer.slice(boundary + 2);
              if (block.includes('event: inbox')) {
                refreshInbox();
                window.dispatchEvent(new Event('operations-inbox-changed'));
              }
            }
            if (buffer.length > 65536) throw new Error('STREAM_FORMAT_INVALID');
          }
        } finally {
          await reader.cancel().catch(() => {});
        }
      } catch {
        /* Polling and focus fetch remain available while SSE reconnects. */
      }
      if (!closed) {
        refreshInbox();
        reconnect = setTimeout(() => void start(), 5000);
      }
    };
    void start();
    const poll = setInterval(() => refreshInbox(), 60_000),
      refresh = () => refreshInbox();
    window.addEventListener('focus', refresh);
    window.addEventListener('operations-inbox-refresh', refresh);
    return () => {
      closed = true;
      abort?.abort();
      clearTimeout(reconnect);
      clearInterval(poll);
      window.removeEventListener('focus', refresh);
      window.removeEventListener('operations-inbox-refresh', refresh);
    };
  }, [key, auth.accessToken, hydrated]);
  useEffect(() => {
    if (!open) {
      setView('all');
      return;
    }
    const outside = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false);
        button.current?.focus();
      }
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', escape);
    };
  }, [open]);
  async function change(id?: string, body?: { read?: boolean; archived?: boolean }) {
    setBusy(true);
    setError('');
    try {
      if (id && body) await apiClient.put(`${operationsRoot}/notifications/${id}`, body);
      else await apiClient.post(`${operationsRoot}/notifications/read-all`, {});
      window.dispatchEvent(new Event('operations-inbox-changed'));
      window.dispatchEvent(new Event('operations-inbox-refresh'));
    } catch (error) {
      setError(error instanceof ApiClientError ? error.serverMessage : 'Chưa thể cập nhật. Hãy thử lại.');
    } finally {
      setBusy(false);
    }
  }
  if (!hydrated || !auth.user) return null;
  return (
    <div className="relative" ref={root}>
      <button
        type="button"
        ref={button}
        className={`relative flex h-11 w-11 items-center justify-center rounded-xl border border-border focus-visible:outline-2 focus-visible:outline-primary ${open ? 'bg-primary text-white' : 'bg-primary/5 text-primary hover:bg-primary/10'}`}
        aria-label={data.unread_count ? `${data.unread_count} thông báo chưa đọc` : 'Thông báo'}
        aria-expanded={open}
        aria-controls={open ? 'admin-notifications-panel' : undefined}
        onClick={() => {
          setOpen((value) => !value);
          if (!open) void load();
        }}
      >
        <BellRing className="h-5 w-5" />
        {data.unread_count ? (
          <span className="absolute right-0 top-0 rounded-full border-2 border-panel bg-primary px-1 text-[10px] font-bold text-white">
            {data.unread_count > 99 ? '99+' : data.unread_count}
          </span>
        ) : null}
      </button>

      {open && (
        <section id="admin-notifications-panel" aria-label="Thông báo" className={css.panel}>
          <header className={css.heading}>
            <h2>Thông báo</h2>
            {view !== 'archived' && data.unread_count > (data.pending_reviews?.length ?? 0) && (
              <button
                type="button"
                className={css.link}
                disabled={busy || loading}
                onClick={() => void change()}
              >
                {data.pending_reviews?.length ? 'Đọc hết, trừ đánh giá' : 'Đánh dấu tất cả đã đọc'}
              </button>
            )}
            <button
              type="button"
              className={css.refresh}
              aria-label="Làm mới thông báo"
              title="Làm mới"
              disabled={loading}
              onClick={() => void load()}
            >
              <RefreshCw size={16} />
            </button>
          </header>
          <NotificationTabs view={view} unread={data.unread_count} select={setView} />
          {error && (
            <div role="alert" className={css.error}>
              {error}{' '}
              <button type="button" onClick={() => void load()}>
                Thử lại
              </button>
            </div>
          )}
          <div className={css.feed} key={view} aria-busy={loading}>
            <ReviewNotices items={data.pending_reviews} onOpen={() => setOpen(false)} />
            {data.items.slice(0, 6).map((item) => (
              <NotificationCard
                key={item.id}
                item={item}
                busy={busy}
                onChange={change}
                onOpen={() => setOpen(false)}
              />
            ))}
            {!error && !data.items.length && !data.pending_reviews?.length && (
              <p className={css.empty}>
                {loading
                  ? 'Đang tải…'
                  : view === 'unread'
                    ? 'Bạn đã đọc hết thông báo.'
                    : view === 'archived'
                      ? 'Chưa có thông báo lưu trữ.'
                      : 'Bạn chưa có thông báo mới.'}
              </p>
            )}
          </div>
          <footer className={css.footer}>
            <Link href={'/notifications' + scope} onClick={() => setOpen(false)}>
              {view === 'archived'
                ? 'Mở kho lưu trữ'
                : view === 'unread'
                  ? 'Xem tất cả chưa đọc'
                  : 'Xem tất cả thông báo'}
            </Link>
            <Link href="/work?view=mine" onClick={() => setOpen(false)}>
              Việc của tôi
            </Link>
          </footer>
        </section>
      )}
    </div>
  );
}

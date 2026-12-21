import css from './notifications.module.css';

export type InboxView = 'all' | 'unread' | 'archived';
export function NotificationTabs({
  view,
  unread,
  select,
}: {
  view: InboxView;
  unread: number;
  select: (view: InboxView) => void;
}) {
  return (
    <div className={css.tabs} role="group" aria-label="Hộp thông báo">
      <button type="button" aria-pressed={view === 'all'} onClick={() => select('all')}>
        Hộp thư
      </button>
      <button type="button" aria-pressed={view === 'unread'} onClick={() => select('unread')}>
        Chưa đọc{unread > 0 && <span>{unread}</span>}
      </button>
      <button type="button" aria-pressed={view === 'archived'} onClick={() => select('archived')}>
        Lưu trữ
      </button>
    </div>
  );
}

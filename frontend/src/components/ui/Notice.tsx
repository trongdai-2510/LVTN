import type { ReactNode } from 'react';
import styles from './feedback.module.css';

export type NoticeTone = 'success' | 'error' | 'warning' | 'info';
export function NoticeIcon({ tone }: { tone: NoticeTone }) {
  return <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {tone === 'success' ? <><circle cx="12" cy="12" r="9" /><path d="m8 12 2.5 2.5L16 9" /></>
      : tone === 'error' ? <><circle cx="12" cy="12" r="9" /><path d="m9 9 6 6m0-6-6 6" /></>
      : tone === 'warning' ? <><path d="m10.3 4.3-8 14A1.8 1.8 0 0 0 4 21h16a1.8 1.8 0 0 0 1.7-2.7l-8-14a2 2 0 0 0-3.4 0Z" /><path d="M12 9v4m0 3v1" /></>
      : <><circle cx="12" cy="12" r="9" /><path d="M12 11v6m0-10v1" /></>}
  </svg>;
}

export function NoticeCloseIcon() {
  return <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
    <path d="m6 6 12 12M18 6 6 18" />
  </svg>;
}

export function Notice({ title, detail, tone = 'info', children, onDismiss, label, id }: {
  title: string; detail?: string; tone?: NoticeTone; children?: ReactNode; onDismiss?: () => void; label?: string; id?: string;
}) {
  return <div id={id} className={styles.notice} data-tone={tone} role={tone === 'error' ? 'alert' : 'status'} aria-label={label ?? title}>
    <span className={styles.noticeIcon}><NoticeIcon tone={tone} /></span>
    <div>
      <p>{title}</p>
      {detail && <p className={styles.detail}>{detail}</p>}
      {children && <div className={styles.inlineActions}>{children}</div>}
    </div>
    {onDismiss && <button type="button" className={styles.close} aria-label="Đóng thông báo" onClick={onDismiss}><NoticeCloseIcon /></button>}
  </div>;
}

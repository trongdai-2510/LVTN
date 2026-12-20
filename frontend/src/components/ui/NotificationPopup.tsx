'use client';
import { useEffect, useId, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { NoticeCloseIcon, NoticeIcon, type NoticeTone } from './Notice';
import styles from './feedback.module.css';

export function NotificationPopup({ title, tone = 'info', detail, closeLabel = "Đóng", onClose, children, embedded }: {
  title: string; tone?: NoticeTone; detail?: string; closeLabel?: string; onClose: () => void; children?: ReactNode; embedded?: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null), close = useRef<HTMLButtonElement>(null), titleId = useId();
  const host = embedded && typeof document !== 'undefined' ? document.querySelector('[data-quote-feedback-host]') : null;
  useEffect(() => {
    const panel = dialog.current;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const overflow = document.body.style.overflow;
    if (panel) { document.body.style.overflow = 'hidden'; panel.showModal(); }
    close.current?.focus({ preventScroll: true });
    return () => { panel?.close(); if (panel) document.body.style.overflow = overflow; requestAnimationFrame(() => { if (opener?.isConnected) opener.focus({ preventScroll: true }); }); };
  }, [host]);
  const content = <>
    <button type="button" className={styles.popupClose} aria-label="Đóng thông báo" onClick={onClose}><NoticeCloseIcon /></button>
    <div className={styles.popupBody} data-tone={tone} role={tone === 'error' ? 'alert' : 'status'} aria-label={title}>
      <span className={styles.popupIcon}><NoticeIcon tone={tone} /></span>
      <h2 id={titleId}>{title}</h2>{detail && <p className={styles.popupDetail}>{detail}</p>}
    </div>
    <div className={styles.popupActions}>{children}<button ref={close} type="button" onClick={onClose}>{closeLabel}</button></div>
  </>;
  if (host) return createPortal(<div className={styles.embedded} data-feedback-embedded="true"
    onKeyDown={event => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      onClose();
    }}>{content}</div>, host);
  return <dialog ref={dialog} className={styles.popup} aria-labelledby={titleId} data-feedback-popup="true"
    onKeyDown={event => event.stopPropagation()} onCancel={event => { event.preventDefault(); event.stopPropagation(); onClose(); }}>{content}</dialog>;
}

"use client";
import { createPortal } from 'react-dom';
import { useEffect, useId, useRef, useState } from 'react';
import { ProductToolIcon } from '@/features/product-tools/ProductToolIcon';
import styles from '@/features/product-tools/productTools.module.css';
import type { PublicProductVariant } from '@/types/contracts/public-product-groups';
import { comparisonKey, type ComparisonReference } from './comparisonState';
import type { ComparisonGroup } from './comparison.types';
import { ComparisonFeedback, type ComparisonMessage } from './ComparisonFeedback';

type Props = {
  group: ComparisonGroup; variants: PublicProductVariant[]; references: ComparisonReference[];
  replaceKey?: string; embedded?: boolean; busy: boolean; feedback: ComparisonMessage | null;
  onChoose: (id: string) => void; onRemove: (key: string) => void; onClose: () => void;
  onDismiss: () => void; onRetry: () => void;
};
export function ComparisonModelPicker({ group, variants, references, replaceKey, embedded, busy, feedback, onChoose, onRemove, onClose, onDismiss, onRetry }: Props) {
  const dialog = useRef<HTMLDialogElement>(null), input = useRef<HTMLInputElement>(null), close = useRef<HTMLButtonElement>(null);
  const [query, setQuery] = useState('');
  const titleId = useId();
  const host = embedded && typeof document !== 'undefined' ? document.querySelector('[data-comparison-model-host]') : null;
  useEffect(() => {
    if (host) { (input.current ?? close.current)?.focus({ preventScroll: true }); return; }
    const panel = dialog.current;
    if (!panel) return;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden'; panel.showModal();
    (input.current ?? close.current)?.focus({ preventScroll: true });
    return () => {
      panel.close(); document.body.style.overflow = overflow;
      requestAnimationFrame(() => { if (opener?.isConnected) opener.focus({ preventScroll: true }); });
    };
  }, [host]);
  const normalized = query.trim().toLocaleLowerCase('vi');
  const visible = variants.filter(variant => `${variant.model_code ?? ''} ${variant.variant_name}`.toLocaleLowerCase('vi').includes(normalized));
  const full = references.length >= 3 && !replaceKey;
  const content = <div className={styles.modelPickerContent} data-model-picker="true">
    <header className={styles.pickerHeader}><ProductToolIcon name="compare" size={22} /><h2 id={titleId}>Chọn biến thể</h2>
      <button ref={close} type="button" className={styles.pickerClose} aria-label="Đóng chọn model" onClick={onClose}><ProductToolIcon name="close" size={18} /></button></header>
    <p className={styles.pickerProductName}>{group.name}</p>
    <div className={styles.pickerBody}>
      {variants.length > 6 && <label className={styles.pickerSearch}><span className="sr-only">Tìm mã biến thể</span><span><ProductToolIcon name="search" size={18} />
        <input ref={input} type="search" value={query} maxLength={150} placeholder="Tìm mã biến thể" onChange={event => setQuery(event.target.value)} /></span></label>}
      {feedback && <ComparisonFeedback message={feedback} onDismiss={onDismiss}>{feedback.retry && <button type="button" onClick={onRetry}>Thử lại</button>}</ComparisonFeedback>}
      <ul className={styles.modelChoices}>{visible.map(variant => {
        const key = comparisonKey({ scope: 'variant', id: variant.id });
        const selected = references.some(item => comparisonKey(item) === key);
        return <li key={variant.id}><button type="button" className={styles.modelChoice} aria-pressed={selected}
          disabled={busy || (selected && Boolean(replaceKey)) || (!selected && full)} onClick={() => selected ? onRemove(key) : onChoose(variant.id)}>
          <strong>{variant.model_code ?? variant.variant_name}</strong>
          <span className={styles.modelChoiceState}>{selected && <span>Đã chọn</span>}<ProductToolIcon name={selected ? 'check' : 'plus'} size={18} /></span>
        </button></li>;
      })}</ul>
      {!visible.length && <p className={styles.pickerEmpty}>Không tìm thấy biến thể</p>}
    </div>
    <footer className={styles.pickerFooter}><span role="status">{busy ? 'Đang kiểm tra…' : `${references.length}/3 đã chọn`}</span>
      <button type="button" className={styles.primary} onClick={onClose}>{busy ? 'Hủy' : 'Xong'}</button></footer>
  </div>;
  if (host) return createPortal(content, host);
  return <dialog ref={dialog} className={styles.modelPicker} aria-labelledby={titleId}
    onCancel={event => { event.preventDefault(); onClose(); }} onClick={event => {
      if (event.target !== event.currentTarget) return;
      const box = event.currentTarget.getBoundingClientRect();
      if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) onClose();
    }}>{content}</dialog>;
}

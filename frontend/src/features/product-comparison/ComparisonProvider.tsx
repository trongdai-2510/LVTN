"use client";
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { createContext, useCallback, useContext, useEffect, useRef, useState, type CSSProperties, type PropsWithChildren } from 'react';
import { ProductToolIcon } from '@/features/product-tools/ProductToolIcon';
import styles from '@/features/product-tools/productTools.module.css';
import { publicFetcher, PublicApiError } from '@/lib/api/public-fetcher';
import { resolveProductComparison } from '@/lib/api/public-product-comparison';
import { NotificationPopup } from '@/components/ui/NotificationPopup';
import type { PublicProductGroupDetailResponse, PublicProductVariant } from '@/types/contracts/public-product-groups';
import { changeComparisonReference, comparisonKey, parseComparisonState, COMPARISON_STORAGE_KEY, type ComparisonReference } from './comparisonState';
import type { ComparisonGroup, ComparisonResult } from './comparison.types';
import feedbackStyles from '@/components/ui/feedback.module.css';
import { ComparisonFeedback, type ComparisonMessage } from './ComparisonFeedback';
import { ComparisonModelPicker } from './ComparisonModelPicker';

type Picker = { group: ComparisonGroup; variants: PublicProductVariant[]; replaceKey?: string };
type ComparisonContext = {
  references: ComparisonReference[]; result: ComparisonResult | null; loading: boolean;
  feedback: ComparisonMessage | null; dismissFeedback: () => void; preparingGroupId: string | null;
  chooseGroup: (group: ComparisonGroup, replaceKey?: string) => void;
  addVariant: (id: string, replaceKey?: string) => void;
  remove: (key: string) => void; clear: () => void; refresh: () => void;
  pickerOpen: boolean; setToolPanelOpen: (open: boolean) => void;
  cancelPicker: () => void;
};
const Context = createContext<ComparisonContext | null>(null);

export function ComparisonProvider({ children, quoteModalOpen }: PropsWithChildren<{ quoteModalOpen: boolean }>) {
  const path = usePathname();
  const [references, setReferences] = useState<ComparisonReference[]>([]), [hydrated, setHydrated] = useState(false);
  const [result, setResult] = useState<ComparisonResult | null>(null), [loading, setLoading] = useState(false);
  const [feedback, setFeedback] = useState<ComparisonMessage | null>(null), [refreshVersion, setRefreshVersion] = useState(0);
  const [picker, setPicker] = useState<Picker | null>(null), [preparingGroupId, setPreparingGroupId] = useState<string | null>(null);
  const [validating, setValidating] = useState(false), [barHeight, setBarHeight] = useState(80), [toolPanelOpen, setToolPanelOpen] = useState(false);
  const currentReferences = useRef(references), touched = useRef(false), requestGeneration = useRef(0);
  const groupRequest = useRef<AbortController | null>(null), mutation = useRef<AbortController | null>(null);
  const bar = useRef<HTMLDivElement>(null);
  currentReferences.current = references;
  const busy = loading || validating || preparingGroupId !== null;
  const showFeedback = !quoteModalOpen && !picker && !toolPanelOpen;
  const showBar = hydrated && references.length > 0 && showFeedback && path !== '/san-pham/so-sanh';
  const reserveBarSpace = hydrated && references.length > 0 && !toolPanelOpen && path !== '/san-pham/so-sanh';
  const dismissFeedback = useCallback(() => setFeedback(null), []);
  const refresh = useCallback(() => setRefreshVersion(value => value + 1), []);

  useEffect(() => {
    if (!showFeedback || !feedback || feedback.tone === 'error') return;
    const timer = window.setTimeout(dismissFeedback, 6000);
    return () => window.clearTimeout(timer);
  }, [feedback, showFeedback, dismissFeedback]);

  useEffect(() => {
    try {
      const state = parseComparisonState(sessionStorage.getItem(COMPARISON_STORAGE_KEY));
      if (!touched.current) { currentReferences.current = state.items; setReferences(state.items); }
      if (state.rejected) setFeedback({ tone: 'info', title: 'Đã cập nhật danh sách' });
    } catch {
      setFeedback({ tone: 'info', title: 'Danh sách chỉ dùng trong lần truy cập này' });
    }
    setHydrated(true);
  }, []);
  useEffect(() => {
    if (!hydrated) return;
    try {
      if (references.length) sessionStorage.setItem(COMPARISON_STORAGE_KEY, JSON.stringify(references));
      else sessionStorage.removeItem(COMPARISON_STORAGE_KEY);
    } catch {
      setFeedback({ tone: 'info', title: 'Chưa lưu được danh sách' });
    }
  }, [references, hydrated]);
  useEffect(() => {
    if (!hydrated) return;
    const generation = ++requestGeneration.current, abort = new AbortController();
    if (!references.length) { setResult(null); setLoading(false); return; }
    setLoading(true);
    setFeedback(previous => previous?.retry ? null : previous);
    void resolveProductComparison(references, AbortSignal.any([abort.signal, AbortSignal.timeout(15000)])).then(next => {
      if (generation !== requestGeneration.current || abort.signal.aborted) return;
      if (next.unavailable.length) {
        const unavailable = new Set(next.unavailable.map(comparisonKey));
        const remaining = currentReferences.current.filter(item => !unavailable.has(comparisonKey(item)));
        currentReferences.current = remaining; setReferences(remaining);
        setFeedback({ tone: 'info', title: 'Một lựa chọn không còn công khai' });
      }
      setResult(next);
    }).catch(cause => {
      if (generation !== requestGeneration.current || abort.signal.aborted) return;
      setResult(null);
      const different = cause instanceof PublicApiError && cause.code === 'COMPARISON_CATEGORY_MISMATCH';
      setFeedback({ tone: 'error', title: different ? 'Danh sách cần được chọn lại' : 'Không tải được so sánh', retry: !different });
    }).finally(() => { if (generation === requestGeneration.current && !abort.signal.aborted) setLoading(false); });
    return () => { requestGeneration.current++; abort.abort(); };
  }, [references, hydrated, refreshVersion]);
  useEffect(() => { window.addEventListener('focus', refresh); return () => window.removeEventListener('focus', refresh); }, [refresh]);
  useEffect(() => {
    if (!showBar || !bar.current) return;
    const observer = new ResizeObserver(entries => setBarHeight(entries[0].target.getBoundingClientRect().height));
    observer.observe(bar.current); return () => observer.disconnect();
  }, [showBar]);
  useEffect(() => () => { groupRequest.current?.abort(); mutation.current?.abort(); }, [path]);

  function closePicker() { mutation.current?.abort(); setPicker(null); setFeedback(null); }
  function remove(key: string) {
    touched.current = true; mutation.current?.abort();
    const next = currentReferences.current.filter(item => comparisonKey(item) !== key);
    currentReferences.current = next; setReferences(next); setFeedback(null);
  }
  function clear() {
    touched.current = true; groupRequest.current?.abort(); mutation.current?.abort();
    currentReferences.current = []; setReferences([]); setPicker(null); setFeedback(null);
  }
  async function add(reference: ComparisonReference, replaceKey?: string) {
    if (mutation.current) return;
    touched.current = true; setFeedback(null);
    const changed = changeComparisonReference(currentReferences.current, reference, replaceKey);
    if (!changed.added) {
      const existing = result?.items.find(item => comparisonKey(item) === comparisonKey(reference));
      const messages: Record<string, ComparisonMessage> = {
        duplicate: { tone: 'info', title: 'Mã này đã được chọn', detail: existing?.model_code ?? existing?.name },
        limit: { tone: 'info', title: 'Bạn đã chọn đủ 3 sản phẩm', detail: 'Bỏ một sản phẩm để thêm lựa chọn khác.' },
        target_changed: { tone: 'info', title: 'Danh sách đã thay đổi. Bạn chọn lại sản phẩm cần thay nhé.' },
        invalid: { tone: 'error', title: 'Mã sản phẩm chưa hợp lệ' },
      };
      setFeedback(messages[changed.reason ?? 'invalid']); return;
    }
    const abort = new AbortController(), original = currentReferences.current;
    mutation.current = abort; setValidating(true);
    try {
      const next = await resolveProductComparison(changed.items, AbortSignal.any([abort.signal, AbortSignal.timeout(15000)]));
      if (abort.signal.aborted || currentReferences.current !== original) return;
      if (next.unavailable.length) {
        setFeedback({ tone: 'error', title: 'Sản phẩm không còn công khai' }); return;
      }
      currentReferences.current = changed.items; setReferences(changed.items); setResult(next); setPicker(null);
      const selected = next.items.find(item => comparisonKey(item) === comparisonKey(reference));
      setFeedback({ tone: 'success', title: replaceKey ? 'Đã thay sản phẩm so sánh' : 'Đã thêm vào danh sách so sánh', detail: selected?.model_code ?? selected?.name });
    } catch (cause) {
      if (abort.signal.aborted || currentReferences.current !== original) return;
      const different = cause instanceof PublicApiError && cause.code === 'COMPARISON_CATEGORY_MISMATCH';
      setFeedback({ tone: 'error', title: different ? 'Bạn hãy chọn sản phẩm cùng danh mục để so sánh.' : 'Chưa thêm được sản phẩm' });
    } finally {
      if (mutation.current === abort) { mutation.current = null; setValidating(false); }
    }
  }
  async function chooseGroup(group: ComparisonGroup, replaceKey?: string) {
    if (groupRequest.current || mutation.current) return;
    const abort = new AbortController(); groupRequest.current = abort;
    setFeedback(null); setPreparingGroupId(group.id);
    try {
      const detail = await publicFetcher<PublicProductGroupDetailResponse>(`/public/product-groups/${encodeURIComponent(group.slug)}`, { signal: AbortSignal.any([abort.signal, AbortSignal.timeout(15000)]) });
      if (abort.signal.aborted) return;
      // Never bind a card to a different product returned by an old slug or stale response.
      if (detail.product_group.id !== group.id || detail.variants.some(variant => variant.product_group_id !== group.id)
        || new Set(detail.variants.map(variant => variant.id)).size !== detail.variants.length) {
        setFeedback({ tone: 'error', title: 'Thông tin sản phẩm đã thay đổi' }); return;
      }
      const current = result?.items.find(item => currentReferences.current.some(reference => comparisonKey(reference) === comparisonKey(item) && comparisonKey(reference) !== replaceKey));
      const mainCategory = detail.product_group.category_level_1_id;
      if (current && mainCategory && mainCategory !== (current.comparison_category_id ?? current.category_id)) {
        setFeedback({ tone: 'error', title: 'Bạn hãy chọn sản phẩm cùng danh mục để so sánh.' }); return;
      }
      if (detail.variants.length <= 1) {
        await add(detail.variants.length ? { scope: 'variant', id: detail.variants[0].id } : { scope: 'group', id: group.id }, replaceKey);
      } else {
        setPicker({ group: { ...group, ...detail.product_group }, variants: detail.variants, replaceKey });
      }
    } catch {
      if (!abort.signal.aborted) setFeedback({ tone: 'error', title: 'Chưa tải được mã sản phẩm' });
    } finally {
      if (groupRequest.current === abort) { groupRequest.current = null; setPreparingGroupId(null); }
    }
  }

  return <Context.Provider value={{ references, result, loading: busy, feedback, dismissFeedback, preparingGroupId,
    chooseGroup: (group, key) => void chooseGroup(group, key), addVariant: (id, key) => void add({ scope: 'variant', id }, key),
    remove, clear, refresh, pickerOpen: Boolean(picker), setToolPanelOpen, cancelPicker: closePicker }}>
    <div data-comparison-container style={reserveBarSpace ? { paddingBottom: barHeight + 24, '--comparison-tray-offset': showBar ? `${barHeight + 24}px` : undefined } as CSSProperties : undefined}>{children}</div>
    {showFeedback && feedback && feedback.tone !== 'error' && (
      <div className={feedbackStyles.toast}>
        <ComparisonFeedback message={feedback} onDismiss={dismissFeedback} />
      </div>
    )}
    {showFeedback && feedback?.tone === 'error' && <NotificationPopup title={feedback.title} tone={feedback.tone} detail={feedback.detail} onClose={dismissFeedback}>
        {feedback.retry && <button type="button" onClick={refresh}>Thử tải lại</button>}
        {!feedback.retry && !result && references.length > 0 && <button type="button" onClick={clear}>Xóa danh sách để chọn lại</button>}
        {references.length > 0 && <Link href="/san-pham/so-sanh" onClick={dismissFeedback}>Xem so sánh</Link>}
    </NotificationPopup>}
    {showBar && <div ref={bar} className={styles.comparisonTray} role="region" aria-label="Danh sách so sánh">
      <div className={styles.trayContent}>
        <strong className={styles.trayTitle}>So sánh {references.length}/3</strong>
        <ul className={styles.trayModels}>{references.map(reference => {
          const item = result?.items.find(item => comparisonKey(item) === comparisonKey(reference));
          const label = item?.model_code ?? item?.name ?? (loading ? 'Đang đọc model…' : 'Model đang chờ tải lại');
          return <li key={comparisonKey(reference)}><span>{label}</span><button type="button" onClick={() => remove(comparisonKey(reference))} aria-label={`Xóa ${label} khỏi so sánh`}><ProductToolIcon name="close" size={16} /></button></li>;
        })}</ul>
        <div className={styles.trayActions}>{references.length >= 2 ? <Link href="/san-pham/so-sanh">So sánh ngay<ProductToolIcon name="arrow" size={17} /></Link> : <span>Chọn thêm một sản phẩm</span>}</div>
      </div>
    </div>}
    {picker && <ComparisonModelPicker embedded={toolPanelOpen} group={picker.group} variants={picker.variants} references={references} replaceKey={picker.replaceKey}
      busy={validating || loading} feedback={feedback} onChoose={id => void add({ scope: 'variant', id }, picker.replaceKey)}
      onRemove={remove} onClose={closePicker} onDismiss={dismissFeedback} onRetry={refresh} />}
  </Context.Provider>;
}
export function useComparison() {
  const context = useContext(Context); if (!context) throw new Error('ComparisonProvider missing'); return context;
}

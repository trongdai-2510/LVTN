'use client';

import Link from 'next/link';
import { mediaAssignmentRequest } from '@/features/operations/workGuidance';
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useMemo, useRef, useState } from 'react';

import { ErrorMessagePanel } from '@/components/ui/ErrorMessagePanel';
import { useAdminToast } from '@/components/feedback/ToastProvider';
import { authStore } from '@/features/auth/auth.store';
import type { AuthState } from '@/features/auth/auth.types';
import { apiClient, ApiClientError } from '@/lib/api-client';
import { endpoints } from '@/lib/api-endpoints';
import { hasPermission, MEDIA_READ_PERMISSIONS, PERMISSIONS } from '@/lib/permissions';
import { canPublishProductRevisions, publishProductRevision } from '@/features/product-domain/productRevisionActions';
import { uploadMediaFiles } from './uploadMediaFiles';
import { taskIsCurrent, type MediaTask } from './mediaTask';
import { MediaBatchPlan } from './MediaBatchPlan';
import { MediaBatchHistory } from './MediaBatchHistory';
import { Check, FileImage, Info, Upload } from '@/components/icons';
import intakeStyles from './mediaIntake.module.css';
import { MediaReviewWorkspace } from './MediaReviewWorkspace';
import { MediaAnalysisQueue, MEDIA_AI_JOB_CREATED_EVENT, type MediaAnalysisJob } from './MediaAnalysisQueue';
import { mediaBatchLabel } from './mediaBatchLabel';
import {OperationsEventHistory} from '@/features/operations/OperationsEventHistory';
import { isDuplicateMedia, mediaSaveHint, MEDIA_BATCH_SELECTED_EVENT, MEDIA_BATCH_SELECTION_KEY, MEDIA_BATCH_UPDATED_EVENT, type LocalAiStatus, type MediaAttachment, type MediaBatch, type MediaBatchDetail } from './mediaAssistantTypes';

const batchEndpoint = endpoints.songThanh.mediaBatches;

export function MediaAssistantPage() {
  const showToast = useAdminToast();
  const router = useRouter();
  const searchParams = useSearchParams();
  const [auth, setAuth] = useState<AuthState>(() => authStore.getState());
  const [batches, setBatches] = useState<MediaBatch[]>([]);
  const [batchListError,setBatchListError]=useState<unknown>(null);
  const [batchListLoading,setBatchListLoading]=useState(true);
  const [restoringBatch,setRestoringBatch]=useState(false);
  const [detail, setDetail] = useState<MediaBatchDetail | null>(null);
  const [selectedItemId, setSelectedItemId] = useState('');
  const [importBatchId, setImportBatchId] = useState(searchParams.get('import_batch_id') ?? '');
  const [jobs, setJobs] = useState<MediaAnalysisJob[]>([]);
  const [dragging, setDragging] = useState(false);
  const [requestedView,setView]=useState<'files'|'groups'>(searchParams.get('view')==='groups'?'groups':'files');
  const [reviewError, setReviewError] = useState('');
  const [reviewProgress, setReviewProgress] = useState('');
  const [reviewResults, setReviewResults] = useState<Record<string, string>>({});
  const stopReview = useRef(false);
  const uploadLock = useRef(false);
  const batchRead = useRef(0);
  const activeBatchId=useRef('');
  const batchHeading = useRef<HTMLHeadingElement>(null);
  const linkedBatchId=searchParams.get('batch_id');
  const previousLinkedBatch=useRef(linkedBatchId);
  const [existingQuery, setExistingQuery] = useState('');
  const [existingFiles, setExistingFiles] = useState<Array<{ id: string; original_filename: string; mime_type: string }>>([]);
  const [localAi, setLocalAi] = useState<LocalAiStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState('');
  const [aiProgress, setAiProgress] = useState('');
  const [notice, setNotice] = useState('');
  useEffect(() => {
    if (notice) showToast({ tone: 'success', title: notice });
  }, [notice, showToast]);
  const [error, setError] = useState<unknown>(null);
  const canPublish = canPublishProductRevisions(auth.roles, auth.permissions);
  const canUpload = auth.permissions.includes(PERMISSIONS.fileCreate);
  const canUseAi = auth.permissions.includes('ai.use');
  const canDelegate = canUseAi && hasPermission(auth.permissions, MEDIA_READ_PERMISSIONS);
  const canAttachImage = auth.permissions.includes(PERMISSIONS.productGroupUpdate);
  const canAttachDocument = auth.permissions.includes(PERMISSIONS.technicalDocumentCreate);
  const canAssign = canAttachImage || canAttachDocument;
  const view = canAssign ? requestedView : 'files';

  useEffect(() => {
    setAuth(authStore.hydrate());
    const unsubscribe = authStore.subscribe(setAuth);
    const linkedBatchId=searchParams.get('batch_id'),linkedImportId=searchParams.get('import_batch_id'),remembered=window.sessionStorage.getItem(MEDIA_BATCH_SELECTION_KEY);
    // The active batch is an independent read. Its availability must not
    // depend on the latest 50 history rows or a successful history request.
    const activeId=linkedBatchId||(!linkedImportId?remembered:null);
    if(activeId){setRestoringBatch(true);void openBatch(activeId,false).finally(()=>setRestoringBatch(false));}
    void loadBatches().then(items=>{if(linkedImportId&&!linkedBatchId){const selected=items.find(batch=>batch.import_batch_id===linkedImportId&&(batch.item_count??0)>0);if(selected)void openBatch(selected.id,false);}});
    void refreshLocalAi();
    return unsubscribe;
  }, []);

  useEffect(() => {
    setSelectedItemId(searchParams.get('item_id') ?? '');
    if(searchParams.get('item_id'))setView('files');
  }, [searchParams]);

  useEffect(()=>{
    if(!linkedBatchId){previousLinkedBatch.current=null;return;}
    if(linkedBatchId===previousLinkedBatch.current||busy)return;
    previousLinkedBatch.current=linkedBatchId;
    if (activeBatchId.current === linkedBatchId) return;
    setDetail(null);setJobs([]);activeBatchId.current='';
    setRestoringBatch(true);setError(null);
    void openBatch(linkedBatchId).finally(()=>setRestoringBatch(false));
  },[linkedBatchId,busy]);

  useEffect(() => {
    function onSelection(event: Event) {
      if (busy) return;
      const id = (event as CustomEvent<string>).detail;
      if (!id) {
        setDetail(null);
        activeBatchId.current='';
        batchRead.current += 1;
        setJobs([]);
        setNotice('');
        return;
      }
      if (!busy && id && id !== activeBatchId.current) void openBatch(id, false);
    }
    function onUpdate(event: Event) {
      const id = (event as CustomEvent<string>).detail;
      if (!busy && id && id === detail?.batch.id) {
        void openBatch(id, false);
        void loadBatches();
      }
    }
    window.addEventListener(MEDIA_BATCH_SELECTED_EVENT, onSelection);
    window.addEventListener(MEDIA_BATCH_UPDATED_EVENT, onUpdate);
    return () => {
      window.removeEventListener(MEDIA_BATCH_SELECTED_EVENT, onSelection);
      window.removeEventListener(MEDIA_BATCH_UPDATED_EVENT, onUpdate);
    };
  }, [detail?.batch.id, busy]);

  async function loadBatches() {
    setBatchListLoading(true);setBatchListError(null);
    try {
      const data = await apiClient.get<{ items: MediaBatch[] }>(batchEndpoint);
      setBatches(data.items ?? []);
      return data.items ?? [];
    } catch (cause) { setBatchListError(cause); return []; }
    finally{setBatchListLoading(false);}
  }

  async function refreshLocalAi() {
    try { setLocalAi(await apiClient.get<LocalAiStatus>(`${batchEndpoint}/ai/status`)); }
    catch { setLocalAi({ available: false, busy: false, model: 'unavailable', locality: 'localhost', message: 'Chưa đọc được trạng thái AI.' }); }
  }

  async function openBatch(id: string, announce = true) {
    const read = ++batchRead.current;
    if (announce) setError(null);
    try {
      const next = await apiClient.get<MediaBatchDetail>(`${batchEndpoint}/${id}`);
      if (read !== batchRead.current) return;
      activeBatchId.current=next.batch.id;
      setDetail(next);
      if (detail?.batch.id !== next.batch.id) { setReviewResults({}); setReviewError(''); }
      if (announce) {
        if (id !== linkedBatchId) router.replace(`/media?batch_id=${id}`, { scroll: false });
        window.sessionStorage.setItem(MEDIA_BATCH_SELECTION_KEY, id);
        window.dispatchEvent(new CustomEvent(MEDIA_BATCH_SELECTED_EVENT, { detail: id }));
      }
      return true;
    } catch (cause) { if (read === batchRead.current) setError(cause); return false; }
  }

  async function uploadFiles(files: File[]) {
    if (!files.length || uploadLock.current || busy || !canUpload) return;
    uploadLock.current = true;
    batchRead.current += 1;
    setBusy(true);
    setError(null);
    try {
      const result = await uploadMediaFiles({ files, currentBatch: detail, importBatchId,
        onProgress: setProgress, onDetail: setDetail,
        onBatchCreated: (created) => {
          setDetail(created);
          setImportBatchId('');
          window.sessionStorage.setItem(MEDIA_BATCH_SELECTION_KEY, created.batch.id);
        }
      });
      setDetail(result.detail);
      activeBatchId.current=result.detail.batch.id;
      const firstId = result.addedItemIds[0];
      setSelectedItemId(firstId ?? '');
      router.replace(`/media?batch_id=${result.detail.batch.id}${firstId ? '&item_id=' + firstId : ''}`, { scroll: false });
      window.dispatchEvent(new CustomEvent(MEDIA_BATCH_SELECTED_EVENT, { detail: result.detail.batch.id }));
      setNotice(`Đã tải ${result.added} tệp${result.matched ? ` · ${result.matched} tệp có gợi ý` : ''}.`);
      if (result.failures.length) setError(new Error(result.failures.join('; ')));
      await loadBatches();
      requestAnimationFrame(() => batchHeading.current?.focus());
    } catch (cause) { setError(cause); }
    finally { uploadLock.current = false; setBusy(false); setProgress(''); }
  }

  function startNewBatch() {
    batchRead.current += 1;
    activeBatchId.current='';
    setDetail(null); setJobs([]); setReviewResults({}); setReviewError(''); setSelectedItemId(''); setNotice(''); setError(null);
    setImportBatchId('');
    window.sessionStorage.removeItem(MEDIA_BATCH_SELECTION_KEY);
    window.dispatchEvent(new CustomEvent(MEDIA_BATCH_SELECTED_EVENT, { detail: '' }));
    if (searchParams.size) router.replace('/media', { scroll: false });
  }

  async function searchExisting() {
    if (existingQuery.trim().length < 2) return;
    setBusy(true);
    setError(null);
    try {
      const params = new URLSearchParams({ q: existingQuery.trim(), deleted_scope: 'active', page_size: '20' });
      const response = await apiClient.get<{ items: Array<{ id: string; original_filename: string; mime_type: string }> }>(`${endpoints.songThanh.files}?${params}`);
      setExistingFiles((response.items ?? []).filter((file) => file.mime_type.startsWith('image/') || file.mime_type === 'application/pdf'));
    } catch (cause) { setError(cause); }
    finally { setBusy(false); }
  }

  async function addExisting(fileId: string) {
    if (!detail) return;
    setBusy(true);
    setError(null);
    try {
      await apiClient.post(`${batchEndpoint}/${detail.batch.id}/items`, { file_id: fileId });
      setNotice('Đã thêm file từ Kho tệp vào lượt đang làm.');
      await openBatch(detail.batch.id);
      await loadBatches();
    } catch (cause) { setError(cause); }
    finally { setBusy(false); }
  }

  async function analyze() {
    if (!detail) return;
    setBusy(true);
    setError(null);
    try {
      const result = await apiClient.post<MediaBatchDetail & { analyzed: number }>(`${batchEndpoint}/${detail.batch.id}/analyze`);
      setDetail(result);
      window.dispatchEvent(new CustomEvent(MEDIA_BATCH_UPDATED_EVENT, { detail: detail.batch.id }));
      setNotice(`Đã đối chiếu ${result.analyzed} file với sản phẩm trong project. Gợi ý chưa gắn file.`);
    } catch (cause) { setError(cause); }
    finally { setBusy(false); }
  }

  async function analyzeLocally(itemId: string) {
    if (!detail) return;
    setBusy(true);
    setError(null);
    try {
      await apiClient.post(`${batchEndpoint}/${detail.batch.id}/items/${itemId}/analysis-jobs`, { request_key: crypto.randomUUID() });
      window.dispatchEvent(new Event(MEDIA_AI_JOB_CREATED_EVENT));
      setNotice('Đã xếp file vào hàng chờ phân tích. Kết quả cần bạn kiểm tra trước khi gán.');
    } catch (cause) { setError(cause); }
    finally { setBusy(false); await refreshLocalAi(); }
  }

  async function analyzeManyLocally() {
    if (!detail || !localAi?.available) return;
    const eligible = detail.items.filter((item) =>
      ['pending', 'suggested', 'unmatched'].includes(item.status) && !item.local_analysis && item.mime_type !== 'image/svg+xml' && !jobs.some(job => job.item_id === item.id && ['queued', 'running'].includes(job.status))
    ).slice(0, 10);
    if (!eligible.length) return;
    setBusy(true);
    setError(null);
    const failures: string[] = [];
    let completed = 0;
    for (const [index, item] of eligible.entries()) {
      setAiProgress(`Đang xếp hàng ${index + 1}/${eligible.length}: ${item.original_filename}`);
      try {
        await apiClient.post(`${batchEndpoint}/${detail.batch.id}/items/${item.id}/analysis-jobs`, { request_key: crypto.randomUUID() });
        completed += 1;
      } catch (cause) {
        failures.push(`${item.source_path}: ${cause instanceof Error ? cause.message : 'không đọc được'}`);
      }
    }
    window.dispatchEvent(new CustomEvent(MEDIA_BATCH_UPDATED_EVENT, { detail: detail.batch.id }));
    setAiProgress('');
    window.dispatchEvent(new Event(MEDIA_AI_JOB_CREATED_EVENT));
    setNotice(`Đã xếp ${completed}/${eligible.length} file vào hàng chờ. ${failures.length ? `Cần xem lại: ${failures.slice(0, 3).join('; ')}` : 'Xem tiến trình bên dưới; kết quả cần xác nhận.'}`);
    setBusy(false);
    await refreshLocalAi();
  }

  async function applyItems(batchId: string, itemIds: string[], announce = true) {
    const result = await apiClient.post<MediaBatchDetail>(`${batchEndpoint}/${batchId}/apply`, { item_ids: itemIds });
    setDetail(result);
    const selected = new Set(itemIds);
    const messages = (result.errors ?? []).map(entry => `${result.items.find(item => item.id === entry.item_id)?.original_filename ?? 'Tệp đã chọn'}: ${entry.message}`);
    if (canPublish) {
      const revisions = new Map(result.items.filter(item => selected.has(item.id)).flatMap(item => item.applied_result ?? [])
        .filter(entry => entry.kind === 'image' && entry.revision_id && entry.review_status === 'pending_review').map(entry => [entry.revision_id!, entry.product_group_id]));
      for (const [revisionId, productId] of revisions) {
        try { await publishProductRevision(productId, revisionId); }
        catch (cause) { messages.push(cause instanceof ApiClientError && cause.status < 500 ? cause.serverMessage : 'Ảnh đã lưu nhưng chưa công bố được. Mở bản sửa để xử lý.'); }
      }
    }
    const fresh = await apiClient.get<MediaBatchDetail>(`${batchEndpoint}/${batchId}`);
    setDetail(fresh);
    if (announce && messages.length) setError(new Error(messages.join('; ')));
    const saved = fresh.items.filter(item => selected.has(item.id) && item.status === 'applied');
    const pending = saved.filter(item => item.applied_result?.some(entry => entry.revision_id && entry.review_status !== 'published')).length;
    const duplicates = saved.filter(isDuplicateMedia).length;
    if (announce) setNotice(saved.length ? `Đã xử lý ${saved.length}/${itemIds.length} tệp${duplicates ? ` · ${duplicates} trùng, không thêm lại` : ''}${pending ? ` · ${pending} ${canPublish ? 'cần công bố' : 'chờ duyệt'}` : ''}.` : '');
    if (announce) {
      window.dispatchEvent(new CustomEvent(MEDIA_BATCH_UPDATED_EVENT, { detail: batchId }));
      await loadBatches();
    }
    return { detail: fresh, success: !messages.length && saved.length === itemIds.length, messages };
  }

  async function confirmItem(itemId: string, decision: { mode: 'skip' | 'attach'; attachments?: MediaAttachment[] }, scope?: string[]) {
    if (!detail || busy) return;
    const batchId = detail.batch.id;
    batchRead.current += 1;
    setBusy(true); setError(null);
    try {
      const confirmed = await apiClient.post<MediaBatchDetail>(`${batchEndpoint}/${batchId}/items/${itemId}/confirm`, { decision });
      setDetail(confirmed);
      if (decision.mode === 'attach') {
        const result = await applyItems(batchId, [itemId]);
        if (result.success) selectNext(result.detail, itemId, scope);
      } else { setNotice('Đã bỏ qua tệp.'); selectNext(confirmed, itemId, scope); }
    } catch (cause) { setError(cause); }
    finally { setBusy(false); }
  }

  async function applyConfirmed(itemIds: string[]) {
    if (!detail || busy || !itemIds.length) return;
    batchRead.current += 1;
    setBusy(true); setError(null);
    try { await applyItems(detail.batch.id, itemIds); }
    catch (cause) { setError(cause); }
    finally { setBusy(false); }
  }

  function selectNext(current: MediaBatchDetail, after: string, scope?: string[]) {
    const items = scope ? scope.flatMap(id => current.items.find(item => item.id === id) ?? []) : current.items;
    const start = items.findIndex(item => item.id === after) + 1;
    const ordered = [...items.slice(start), ...items.slice(0, start)];
    const next = ordered.find(item => !['applied', 'skipped'].includes(item.status));
    if (next) selectItem(current.batch.id, next.id);
  }

  function selectItem(batchId: string, itemId: string) {
    setSelectedItemId(itemId);
    setError(null);
    const params = new URLSearchParams(searchParams.toString());
    params.set('batch_id', batchId);
    params.set('item_id', itemId);
    router.replace(`/media?${params}`, { scroll: false });
  }

  async function assignReviewed(reviewTasks:MediaTask[]) {
    if (!detail || busy || !reviewTasks.length || reviewTasks.some(task=>task.attachment.kind==='image'?!canAttachImage:!canAttachDocument)) return;
    const batchId = detail.batch.id;
    setBusy(true); setReviewError(''); setReviewResults({}); stopReview.current = false;
    batchRead.current += 1;
    try {
      let current = await apiClient.get<MediaBatchDetail>(`${batchEndpoint}/${batchId}`);
      setDetail(current);
      if(canUseAi){const latest=await apiClient.get<{items:MediaAnalysisJob[]}>(`${batchEndpoint}/${batchId}/analysis-jobs`);if(latest.items.some(job=>['queued','running'].includes(job.status)&&reviewTasks.some(task=>task.itemId===job.item_id)))throw new Error('Có tệp đang được AI đọc. Chờ đọc xong rồi kiểm tra lại đích gán.');}
      if (reviewTasks.some(task => !taskIsCurrent(task, current))) throw new Error('Gợi ý đã thay đổi. Kiểm tra lại danh sách gán trước khi tiếp tục.');
      for (const [index, task] of reviewTasks.entries()) {
        if (stopReview.current) break;
        if (!taskIsCurrent(task, current)) throw new Error('Một gợi ý vừa thay đổi. Kiểm tra lại các ảnh còn lại.');
        setReviewProgress(`Đang gán ${index + 1}/${reviewTasks.length}: ${task.fileName}`);
        current = await apiClient.post<MediaBatchDetail>(`${batchEndpoint}/${batchId}/items/${task.itemId}/confirm`, { decision: { mode: 'attach', attachments: [task.attachment] } });
        setDetail(current);
        const result = await applyItems(batchId, [task.itemId], false);
        current = result.detail;
        const updated = current.items.find(item => item.id === task.itemId);
        const outcome = updated?.applied_result ?? [];
        const savedLabel = task.attachment.kind === 'document' ? 'Đã lưu tài liệu riêng tư' : 'Đã gán ảnh';
        const message = result.success
          ? updated && isDuplicateMedia(updated) ? 'Trùng · không thêm lại'
            : outcome.some(entry => entry.review_status === 'published') ? 'Đã gán và công bố'
            : outcome.some(entry => entry.review_status === 'pending_review') ? 'Đã gửi duyệt' : savedLabel
          : result.messages.join('; ') || 'Cần kiểm tra lại tệp';
        setReviewResults(previous => ({ ...previous, [task.itemId]: message }));
        if (!result.success) { setSelectedItemId(task.itemId); break; }
      }
      await loadBatches();
    } catch (cause) { setReviewError(cause instanceof ApiClientError ? cause.serverMessage : cause instanceof Error ? cause.message : 'Chưa hoàn tất gán tệp.'); }
    finally { setReviewProgress(''); setBusy(false); window.dispatchEvent(new CustomEvent(MEDIA_BATCH_UPDATED_EVENT,{detail:batchId})); }
  }

  const counts = useMemo(() => {
    const items = detail?.items ?? [];
    return { total: items.length, suggested: items.filter((item) => item.status === 'suggested').length,
      unresolved: items.filter((item) => ['pending', 'suggested', 'unmatched', 'failed'].includes(item.status)).length,
      confirmed: items.filter((item) => item.status === 'confirmed').length,
      duplicates: items.filter(isDuplicateMedia).length,
      skipped: items.filter((item) => item.status === 'skipped').length,
      applied: items.filter((item) => item.status === 'applied'&&!item.applied_result?.some(result=>result.revision_id&&result.review_status!=='published')).length,
      awaitingReview:items.filter(item=>item.status==='applied'&&item.applied_result?.some(result=>result.revision_id&&result.review_status!=='published')).length };
  }, [detail]);
  const unreadCount = detail?.items.filter((item) =>
    ['pending', 'suggested', 'unmatched'].includes(item.status) && !item.local_analysis && item.mime_type !== 'image/svg+xml' && !jobs.some(job => job.item_id === item.id && ['queued', 'running'].includes(job.status))
  ).length ?? 0;
  const hasFiles = counts.total > 0;
  const canAdd = canUpload && !busy && !restoringBatch && (!detail || ['open', 'partially_applied'].includes(detail.batch.status));
  const visibleBatches = batches.filter(batch => (batch.item_count ?? 0) > 0);
  const processedCount = counts.applied + counts.awaitingReview + counts.skipped;
  const allProcessed = hasFiles && processedCount === counts.total;
  const confirmed = detail?.items.filter(item => item.status === 'confirmed' && (item.mime_type.startsWith('image/') ? canAttachImage : canAttachDocument)) ?? [];
  const confirmedIds = confirmed.map(item => item.id);
  return <section aria-labelledby="media-assistant-title" className={`mx-auto max-w-7xl space-y-5 ${intakeStyles.page}`}>
    <header className={intakeStyles.heading}>
      <div><h1 id="media-assistant-title">Ảnh &amp; tài liệu</h1>{canUpload && !hasFiles && <p>Tải ảnh, PDF lên và chọn sản phẩm nhận tệp. Bạn có thể dừng và mở lại lượt đang làm.</p>}</div>
      <div className="flex flex-wrap gap-2">
        {detail && <button type="button" disabled={busy} onClick={startNewBatch} className="min-h-11 rounded-lg border border-border px-3 text-sm font-medium disabled:opacity-50">{canUpload ? 'Lượt mới' : 'Về danh sách'}</button>}
      </div>
    </header>
    {canUpload && <ol className={intakeStyles.steps} data-compact={hasFiles} aria-label="Các bước gán ảnh và tài liệu">
      <li aria-current={!hasFiles ? 'step' : undefined} data-complete={hasFiles}><span className={intakeStyles.stepNumber}>{hasFiles ? <Check size={16} aria-hidden="true" /> : '1'}</span><span><strong>Tải tệp lên</strong><small>Chọn ảnh hoặc tài liệu PDF</small></span></li>
      <li aria-current={hasFiles && !allProcessed ? 'step' : undefined} data-complete={allProcessed}><span className={intakeStyles.stepNumber}>{allProcessed ? <Check size={16} aria-hidden="true" /> : '2'}</span><span><strong>Chọn sản phẩm</strong><small>Xem tệp và kiểm tra nơi gán</small></span></li>
      <li aria-current={allProcessed ? 'step' : undefined}><span className={intakeStyles.stepNumber}>3</span><span><strong>Lưu và kiểm tra</strong><small>Xem kết quả gán và trạng thái duyệt</small></span></li>
    </ol>}
    {Boolean(error)&&!(detail&&hasFiles&&view==='files') && <ErrorMessagePanel error={error} compact revealOnMount={false} />}
    {Boolean(batchListError) && <div role="alert" aria-label="Không tải được danh sách lượt media" className="flex flex-wrap items-center gap-3 text-sm"><span>Chưa tải được lịch sử lượt.</span><button type="button" disabled={batchListLoading} className="min-h-11 font-semibold text-primary underline" onClick={() => void loadBatches()}>Tải lại danh sách lượt</button></div>}
    {restoringBatch && <p role="status" className="text-sm text-muted-foreground">Đang mở lượt đã lưu…</p>}
    {(importBatchId || detail?.batch.import_batch_id) && <p className="text-sm text-primary">Đi cùng <Link className="underline" href={'/import/' + (detail?.batch.import_batch_id || importBatchId)}>lô Excel đã mở</Link></p>}

    {canUpload && !allProcessed && <details open={!hasFiles}><summary className={hasFiles?"min-h-11 cursor-pointer py-3 text-sm font-medium text-primary":"hidden"}>Thêm tệp vào đợt</summary>
    <section aria-label="Tải ảnh và tài liệu" data-dragging={dragging} data-empty={!hasFiles} aria-busy={Boolean(progress)}
      onDragOver={event => { if (canAdd && event.dataTransfer.types.includes('Files')) { event.preventDefault(); setDragging(true); } }}
      onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget as Node)) setDragging(false); }}
      onDrop={event => { event.preventDefault(); setDragging(false); if (canAdd) void uploadFiles(Array.from(event.dataTransfer.files)); }}
      className={intakeStyles.upload}>
      {!hasFiles && <span className={intakeStyles.uploadIcon}><Upload size={26} aria-hidden="true" /></span>}
      <div><h2>{dragging ? 'Thả tệp để tải lên' : hasFiles ? 'Thêm ảnh hoặc PDF' : 'Kéo ảnh hoặc PDF vào đây'}</h2>{!hasFiles && <p className={intakeStyles.uploadDescription}>Hoặc chọn tệp từ máy tính. Sau khi tải lên, bạn sẽ xem từng tệp và chọn sản phẩm cần gán.</p>}</div>
      <div className={intakeStyles.uploadActions}>
        <input id="media-file-picker" aria-label="Chọn ảnh hoặc PDF" type="file" multiple accept=".jpg,.jpeg,.png,.webp,.svg,.pdf" disabled={!canAdd} className="sr-only" onChange={event => { const files = Array.from(event.target.files ?? []); event.currentTarget.value = ''; void uploadFiles(files); }} />
        <button type="button" disabled={!canAdd} onClick={() => document.getElementById('media-file-picker')?.click()} className="min-h-11 rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground disabled:opacity-50"><Upload size={18} aria-hidden="true" />{progress ? 'Đang tải…' : 'Chọn tệp'}</button>
        <input id="media-folder-picker" aria-label="Chọn thư mục ảnh" type="file" multiple disabled={!canAdd} className="sr-only" ref={element => { if (element) element.setAttribute('webkitdirectory', ''); }} onChange={event => { const files = Array.from(event.target.files ?? []); event.currentTarget.value = ''; void uploadFiles(files); }} />
        <button type="button" disabled={!canAdd} onClick={() => document.getElementById('media-folder-picker')?.click()} className="min-h-11 rounded-lg border border-border px-3 text-sm font-medium disabled:opacity-50"><FileImage size={18} aria-hidden="true" />Chọn thư mục</button>
      </div>
      {!hasFiles && <><p className={intakeStyles.formats}>JPG, PNG, WebP, SVG, PDF · Tối đa 25 MB/tệp · 500 tệp/lượt</p><div className={intakeStyles.tip}><Info size={16} aria-hidden="true" /><p><strong>Mẹo chọn tệp:</strong> Đặt mã model trong tên ảnh hoặc thư mục, ví dụ <strong>S18CC31RJ5E.png</strong>, để tìm sản phẩm dễ hơn.</p></div></>}
      {progress && <p role="status" className="w-full break-words text-sm text-primary">{progress}</p>}
      {detail?.batch.status === 'applied' && <p className="w-full text-sm text-muted-foreground">Lượt đã kết thúc. Chọn “Lượt mới” để thêm tệp.</p>}
    </section>

    </details>}
    {detail && hasFiles && <>
      <div className={intakeStyles.progress}><div className={intakeStyles.progressCopy}><strong>{allProcessed ? counts.awaitingReview ? 'Đã xử lý hết tệp · còn bản sửa cần duyệt' : 'Đã xử lý hết tệp trong lượt' : `Còn ${counts.total - processedCount} tệp cần xử lý`}</strong><span>{counts.applied - counts.duplicates} gán mới{counts.duplicates ? ` · ${counts.duplicates} trùng, không thêm lại` : ''}{counts.awaitingReview ? ` · ${counts.awaitingReview} cần duyệt` : ''}{counts.skipped ? ` · ${counts.skipped} bỏ qua` : ''} / {counts.total} tệp</span></div><progress aria-label="Tiến độ xử lý tệp" value={processedCount} max={counts.total} /></div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0"><h2 ref={batchHeading} tabIndex={-1} className="scroll-mt-24 break-words font-semibold text-text focus:outline-none">{mediaBatchLabel(detail.batch)}</h2></div>
        <div className="flex flex-wrap gap-2">
          {canDelegate && detail.items.some(item => ['pending', 'suggested', 'unmatched'].includes(item.status) && (item.mime_type.startsWith('image/') ? canAttachImage : canAttachDocument)) && ['open', 'partially_applied'].includes(detail.batch.status) &&
            <div className="flex flex-wrap items-center gap-2"><span className="text-xs text-muted-foreground">{canPublish ? 'Ảnh khớp có thể hiện ngay trên website.' : 'Ảnh do NIA gán sẽ chờ Super Admin duyệt.'}</span>
            <button type="button" disabled={busy || restoringBatch || jobs.some(job => ['queued', 'running'].includes(job.status))}
              onClick={() => window.dispatchEvent(new CustomEvent('nia-work-request', { detail: {
                key: crypto.randomUUID(), context: { resource: 'media', id: detail.batch.id },
                work: { title: mediaBatchLabel(detail.batch), source_record_id: detail.batch.id, source_module: 'media', route: `/media?batch_id=${detail.batch.id}` },
                question: mediaAssignmentRequest
              } }))} className="min-h-11 rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground disabled:opacity-50">Nhờ NIA gán tệp</button></div>}
          {canAssign && !allProcessed && <button type="button" disabled={busy || !['open', 'partially_applied'].includes(detail.batch.status)} onClick={() => void analyze()} className="min-h-11 rounded-lg border border-border px-3 text-sm disabled:opacity-50">Tìm lại theo tên tệp</button>}
          {canUseAi && unreadCount > 0 && <button type="button" disabled={busy || !localAi?.available} onClick={() => void analyzeManyLocally()} className="min-h-11 rounded-lg border border-border px-3 text-sm text-primary disabled:opacity-50">AI đọc {Math.min(unreadCount, 10)} tệp</button>}
          {confirmedIds.length > 0 && <div className="flex flex-wrap items-center gap-2"><span className="text-xs text-muted-foreground">{mediaSaveHint(canPublish, confirmed.some(item=>item.mime_type.startsWith('image/')), confirmed.some(item=>item.mime_type==='application/pdf'))}</span><button type="button" disabled={busy} onClick={() => void applyConfirmed(confirmedIds)} className="min-h-11 rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground disabled:opacity-50">{`Gán ${confirmedIds.length} tệp đã xác nhận`}</button></div>}
        </div>
      </div>
      {canAssign && <div role="group" aria-label="Cách kiểm tra tệp" className="flex flex-wrap gap-1 border-b border-border"><button type="button" disabled={busy} aria-pressed={view==='files'} onClick={()=>setView('files')} className={'min-h-11 border-b-2 px-4 text-sm font-medium '+(view==='files'?'border-primary text-primary':'border-transparent text-muted-foreground')}>Kiểm tra từng tệp</button><button type="button" disabled={busy} aria-pressed={view==='groups'} onClick={()=>setView('groups')} className={'min-h-11 border-b-2 px-4 text-sm font-medium '+(view==='groups'?'border-primary text-primary':'border-transparent text-muted-foreground')}>Gán theo nhóm</button></div>}
      {canUseAi&&<MediaAnalysisQueue key={`jobs:${detail.batch.id}`} batchId={detail.batch.id} items={detail.items} onJobsChange={setJobs}/>}
      {view==='files'?<MediaReviewWorkspace key={detail.batch.id} detail={detail} selectedId={selectedItemId} onSelect={id=>selectItem(detail.batch.id,id)} busy={busy} jobs={jobs} error={error} canImage={canAttachImage} canDocument={canAttachDocument} canPublish={canPublish} canAnalyze={canUseAi&&Boolean(localAi?.available)} onConfirm={confirmItem} onAnalyze={analyzeLocally}
        onAssign={tasks=>void assignReviewed(tasks)} onStop={()=>{stopReview.current=true;setReviewProgress('Sẽ dừng sau tệp đang xử lý…');}} progress={reviewProgress} assignmentError={reviewError} results={reviewResults}/>:<MediaBatchPlan key={`plan:${detail.batch.id}`} detail={detail} jobs={jobs} busy={busy} canImage={canAttachImage} canDocument={canAttachDocument} canPublish={canPublish}
        onAssign={tasks=>void assignReviewed(tasks)} onInspect={id=>{selectItem(detail.batch.id,id);setView('files');}}
        progress={reviewProgress} error={reviewError} results={reviewResults} onStop={()=>{stopReview.current=true;setReviewProgress('Sẽ dừng sau tệp đang xử lý…');}}/>
      }
      {aiProgress&&<p role="status" className="text-sm text-primary">{aiProgress}</p>}
      {canUpload && ['open', 'partially_applied'].includes(detail.batch.status) && <details className="border-b border-border py-3 text-sm"><summary className="cursor-pointer font-semibold text-primary">Chọn từ Kho tệp</summary><div className="mt-3 flex gap-2"><input aria-label="Tìm file trong Kho tệp" value={existingQuery} onChange={event => setExistingQuery(event.target.value)} onKeyDown={event => { if (event.key === 'Enter') void searchExisting(); }} className="h-11 min-w-0 flex-1 rounded-lg border border-border bg-panel px-3" placeholder="Tên tệp" /><button type="button" disabled={busy || existingQuery.trim().length < 2} onClick={() => void searchExisting()} className="min-h-11 rounded-lg border border-border px-4 disabled:opacity-50">Tìm</button></div>{existingFiles.map(file => <div key={file.id} className="mt-2 flex items-center justify-between gap-2 border-b border-border py-2"><span className="min-w-0 break-all">{file.original_filename}</span><button type="button" disabled={!canAdd} onClick={() => void addExisting(file.id)} className="min-h-11 shrink-0 px-3 font-medium text-primary disabled:opacity-50">Thêm</button></div>)}</details>}
      <OperationsEventHistory source="media" id={detail.batch.id} refreshKey={JSON.stringify([counts, detail.items.map(item => Boolean(item.error_message))])} />
    </>}
    <MediaBatchHistory canUpload={canUpload} canAssign={canAssign} batches={visibleBatches} activeId={detail?.batch.id} busy={busy || restoringBatch} loading={batchListLoading} unavailable={Boolean(batchListError)} onOpen={id => {
      setJobs([]); setRestoringBatch(true);
      void openBatch(id).then(opened => { if (opened) requestAnimationFrame(() => batchHeading.current?.focus()); }).finally(() => setRestoringBatch(false));
    }} />
  </section>;
}

'use client';

import Link from 'next/link';
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { useAuthState } from '@/features/auth/useAuthState';
import { ApiClientError, apiClient } from '@/lib/api-client';
import type { NiaDetail,NiaContext,NiaWorkContext,NiaWorkRequest,NiaMediaReply } from './nia.types';
import { NiaWorkdesk } from './NiaWorkdesk';
import { NiaConversation } from './NiaConversation';
import {mediaWorkStates,mediaQuestionFiles} from './NiaMediaWorkState';
import {mediaBatchLabel} from '../mediaAssistant/mediaBatchLabel';
import type {MediaBatch} from '../mediaAssistant/mediaAssistantTypes';
import {mediaReviewRequest, workQuestionLabel, workLinks} from '../operations/workGuidance';
import {questionLabel,workForTurn} from './niaPresentation';
import { NiaTaskPanel, type NiaActionTarget } from './NiaTaskPanel';
import {editableNiaResources} from './niaCapabilities';
import { Modal } from '@/components/ui/Modal';
import styles from './nia.module.css';
import {MEDIA_BATCH_UPDATED_EVENT} from '@/features/mediaAssistant/mediaAssistantTypes';
import { AssistantMascot } from '@/features/mediaAssistant/AssistantMascot';
import { niaErrorText as errorText } from './niaErrors';
import { canReadOperationsSource, sourceLabels } from '@/features/operations/operations.types';
import { ArrowUp, ArrowRight, ArrowUpRight, History, Plus, Search, Pencil, FileText, FileImage, ArrowDown, MessageSquare, X, Package, Mail, FolderKanban, ClipboardList } from '@/components/icons';

const root = '/song-thanh/nia';
const workIcons = {media:FileImage,import:ClipboardList,page_content:FileText,project:FolderKanban,service:FileText,product_revision:Package,quote:ClipboardList,contact:Mail};
const contentStatuses: Record<string,string> = {
  draft: 'Bản nháp', pending_review: 'Chờ duyệt', approved: 'Đã duyệt', published: 'Đã xuất bản', archived: 'Đã lưu trữ', rejected: 'Đã từ chối'
};
function latestPosition(container:HTMLElement){
  const step=container.querySelector<HTMLElement>('[data-current-turn] [data-nia-next-step]');
  if (!step) {
    const turn = container.querySelector<HTMLElement>('[data-current-turn]:last-child');
    if (turn && turn.offsetHeight <= container.clientHeight + 24)
      return container.scrollTop + turn.getBoundingClientRect().top - container.getBoundingClientRect().top - 12;
    return container.scrollHeight;
  }
  const turn = step.closest('[data-current-turn]');
  const bounds = container.getBoundingClientRect();
  const target = step.getBoundingClientRect();
  const start = turn?.getBoundingClientRect().top ?? target.top;
  // Keep the question visible with its answer whenever both fit.
  const top = Math.max(start - 12, Math.min(target.top - 12, target.bottom - bounds.height + 18));
  return container.scrollTop + top - bounds.top;
}
function currentStepVisible(container:HTMLElement){
  const step=container.querySelector<HTMLElement>('[data-current-turn] [data-nia-next-step]');if(!step)return false;
  const bounds=container.getBoundingClientRect(),rect=step.getBoundingClientRect();
  return rect.bottom>bounds.top+60&&rect.top<bounds.bottom-60;
}

export function NiaWorkspace({ compact = false, context = {}, onClose, visible = true,request,work,onRequestHandled }: { compact?: boolean; context?: NiaContext; onClose?: () => void; visible?: boolean;request?:NiaWorkRequest;work?:NiaWorkContext;onRequestHandled?:()=>void }) {
  const auth = useAuthState();
  const formId = useId();
  const [conversations, setConversations] = useState<{ id: string; title: string }[]>([]);
  const [selected, setSelected] = useState('');
  const [detail, setDetail] = useState<NiaDetail | null>(null);
  const [health, setHealth] = useState<{ provider: string; live_requests_enabled: boolean; configured?: boolean } | null>(null);
  const [question, setQuestion] = useState('');
  const [error, setError] = useState('');
  const [connectionError,setConnectionError]=useState(''),[connectionAttempt,setConnectionAttempt]=useState(0);
  const [notice, setNotice] = useState('');
  const [memoryOpen,setMemoryOpen]=useState(false);
  const [memories,setMemories]=useState<{id:string;title:string;body:string;version:number;expires_at:string}[]>([]);
  const [busy, setBusy] = useState(false);
  const [controlBusy,setControlBusy]=useState(false);
  const [loading, setLoading] = useState(true);
  const [deskOpen,setDeskOpen]=useState(true);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyQuery, setHistoryQuery] = useState('');
  const [task, setTask] = useState<'lookup' | 'update' | null>(null);
  const [actionTarget, setActionTarget] = useState<NiaActionTarget | null>(null);
  const [submittedQuestion, setSubmittedQuestion] = useState<string | null>(null);
  const [submittedWork,setSubmittedWork]=useState<NiaWorkContext|null>(null);
  const [composerOpen,setComposerOpen]=useState(false);
  const sending = submittedQuestion !== null;
  const latestFlow = detail?.workflows.at(-1);
  const currentWork = workForTurn(latestFlow, auth.permissions, work);
  const activeWorkflow=detail?.workflows.some(flow=>flow.status==='running')??false;
  const workCandidate = sending ? submittedWork : currentWork ?? (activeWorkflow ? null : request?.work);
  const activeWork=workCandidate&&canReadOperationsSource(auth.permissions,workCandidate.source_module)?workCandidate:null;
  const contentStatus = activeWork?.source_status && ['page_content','project','service'].includes(activeWork.source_module)
    ? contentStatuses[activeWork.source_status] : undefined;
  const deskTitle = work && canReadOperationsSource(auth.permissions, work.source_module) ? work.title : undefined;
  const WorkIcon = activeWork ? workIcons[activeWork.source_module] : FileText;
  const readableLatest=latestFlow?.evidence.every(source=>source.required_permissions.every(code=>auth.permissions.includes(code)));
  const awaitingInput=Boolean(latestFlow?.result&&readableLatest&&!latestFlow.needs_refresh&&!['running','cancelled','failed'].includes(latestFlow.status)&&mediaWorkStates(latestFlow.evidence).some(state=>mediaQuestionFiles(state).length>0&&!(Number(state.analysis.remaining_eligible)>0)));
  const needsReply = readableLatest && latestFlow && !latestFlow.needs_refresh && !['failed', 'cancelled', 'paused'].includes(latestFlow.status) && !activeWorkflow && !sending && latestFlow.result?.next_step && !awaitingInput;
  const refreshedMedia=useRef(new Set<string>());
  useEffect(()=>setComposerOpen(false),[latestFlow?.id]);
  useEffect(()=>{
    if(!latestFlow||['running','paused'].includes(latestFlow.status))return;
    const key=`${latestFlow.id}:${latestFlow.steps.length}`;
    if(refreshedMedia.current.has(key))return;
    const batches=latestFlow.evidence.filter(source=>['media_apply_matches','action_apply'].includes(source.tool_name)&&source.required_permissions.every(code=>auth.permissions.includes(code))).flatMap(source=>{
      const data=source.data as {batch_id?:unknown}|null;
      return typeof data?.batch_id==='string'?[data.batch_id]:[];
    });
    if(!batches.length)return;
    refreshedMedia.current.add(key);
    for(const id of new Set(batches))window.dispatchEvent(new CustomEvent(MEDIA_BATCH_UPDATED_EVENT,{detail:id}));
  },[latestFlow,auth.permissions]);

  const messageRetry = useRef<{ signature: string; key: string } | null>(null);
  const requestContext=useRef<NiaContext|null>(null);
  const handledWorkRequest=useRef('');
  const drafts = useRef<Record<string, string>>({});
  const draftOwner = useRef('');
  const composerMenu = useRef<HTMLDetailsElement>(null);
  const focusOnOpen = useRef(true);
  const performing=useRef(false);
  const mounted = useRef(true);
  const detailVersion = useRef(0);
  const questionInput = useRef<HTMLTextAreaElement>(null);
  const taskTrigger=useRef<HTMLElement|null>(null);
  const timeline = useRef<HTMLDivElement>(null);
  const followLatest = useRef(true);
  const scrollIntent=useRef(false);
  const [scrollAway, setScrollAway] = useState(false);
  const pausePolling = useRef(false);
  const allowed = auth.permissions.includes('ai.use');
  const permissionRevision = [...auth.roles].sort().join('|') + ':' + [...auth.permissions].sort().join('|');
  const batchScope = context.resource === 'media' && context.id ? ':media:' + context.id : '';
  const storageKey = `nia-conversation:${auth.user?.id ?? ''}${batchScope}`;

  useEffect(() => {
    if (!auth.user?.id) return;
    const key = `nia-draft:${auth.user.id}${batchScope}`;
    try {
      if (draftOwner.current !== key) { draftOwner.current = key; setQuestion(sessionStorage.getItem(key) ?? ''); return; }
      sessionStorage.setItem(key, question);
    } catch { /* Keep the local draft if browser storage is unavailable. */ }
  }, [auth.user?.id, question, batchScope]);

  useEffect(() => {
    if (!visible) { focusOnOpen.current = true; return; }
    if (questionInput.current && focusOnOpen.current && !loading && !busy && !sending && !task && !historyOpen) { questionInput.current?.focus({ preventScroll: true }); focusOnOpen.current = false; }
  }, [visible, loading, busy, sending, task, historyOpen,deskOpen]);

  useEffect(() => {
    const close = (event: PointerEvent) => { if (composerMenu.current && !composerMenu.current.contains(event.target as Node)) composerMenu.current.open = false; };
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  }, []);

  useEffect(() => {
    const input = questionInput.current;
    if (!input || !visible) return;
    input.style.height = 'auto';
    input.style.height = `${Math.min(input.scrollHeight, 128)}px`;
  }, [question, compact, visible,deskOpen]);

  const showingDesk = compact && deskOpen;
  useLayoutEffect(() => {
    followLatest.current = true;
    scrollIntent.current = false;
    setScrollAway(false);
    if (visible && timeline.current) {
      timeline.current.scrollTop = showingDesk ? 0 : latestPosition(timeline.current);
    }
  }, [selected, visible, showingDesk]);

  useLayoutEffect(() => {
    if (!visible || showingDesk || !followLatest.current || !timeline.current) return;
    scrollIntent.current = false;
    timeline.current.scrollTop = latestPosition(timeline.current);
  }, [detail, submittedQuestion, visible, showingDesk, loading, deskOpen]);

  useEffect(() => {
    const container = timeline.current, content = container?.firstElementChild;
    if (!container || !content || !visible || showingDesk) return;
    const observer = new ResizeObserver(() => {
      if (followLatest.current) {scrollIntent.current=false;container.scrollTop = latestPosition(container);}
      setScrollAway(container.scrollHeight - container.clientHeight - container.scrollTop > 80&&!currentStepVisible(container));
    });
    observer.observe(content);
    return () => observer.disconnect();
  }, [visible, allowed, showingDesk]);

  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useEffect(() => {
    if (!auth.hydrated || !allowed) { setLoading(false); return; }
    if (!visible) return;
    let active = true;
    setLoading(true);
    Promise.all([apiClient.get<{ items: { id: string; title: string }[] }>(`${root}/conversations`), apiClient.get<{ provider: string; live_requests_enabled: boolean; configured?: boolean }>(`${root}/health`)])
      .then(([history, status]) => {
        if (!active) return;
        setConversations(history.items); setHealth(status); setConnectionError('');
        const previous = sessionStorage.getItem(storageKey);
        if (previous && history.items.some((item) => item.id === previous)) setSelected(previous);
      }).catch((cause) => { if (active) {setConnectionError(errorText(cause));setHealth(null);} }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [auth.hydrated, allowed, storageKey, permissionRevision, visible,connectionAttempt]);

  useEffect(() => {
    if (!selected) { setDetail(null); return; }
    let active = true;
    const version = ++detailVersion.current;
    setDetail(null); setLoading(true); setError('');
    sessionStorage.setItem(storageKey, selected);
    apiClient.get<NiaDetail>(`${root}/conversations/${selected}`).then((data) => { if (active && version === detailVersion.current) setDetail(data); })
      .catch((cause) => { if (active) setError(errorText(cause)); }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [selected, storageKey, permissionRevision]);

  useEffect(() => {
    if ((!busy&&!activeWorkflow) || !selected || !visible) return;
    pausePolling.current=false;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      if (!active || pausePolling.current) return;
      const version = ++detailVersion.current;
      try {
        const current = await apiClient.get<NiaDetail>(`${root}/conversations/${selected}`);
        if (active && !pausePolling.current && version === detailVersion.current) setDetail(current);
      } catch (cause) {
        if (active && cause instanceof ApiClientError && [401, 403].includes(cause.status)) {
          setDetail(null); setError(errorText(cause)); return;
        }
      } finally {
        if (active && !pausePolling.current) timer = setTimeout(() => void poll(), 1500);
      }
    }
    timer = setTimeout(() => void poll(), 600);
    return () => { active = false; clearTimeout(timer); };
  }, [busy, activeWorkflow, selected, permissionRevision,visible]);

  async function ensureConversation(title?: string,forceNew=false) {
    if (selected&&!forceNew) return selected;
    const created = await apiClient.post<{ id: string; title: string }>(`${root}/conversations`, { title: title || question.trim().slice(0, 100) || 'Cuộc trò chuyện mới' });
    if (mounted.current) { setConversations((items) => [created, ...items]); setSelected(created.id); }
    return created.id;
  }
  async function refresh(id = selected) {
    if (!id) return;
    pausePolling.current = true;
    const version = ++detailVersion.current;
    const next = await apiClient.get<NiaDetail>(`${root}/conversations/${id}`);
    if (mounted.current && version === detailVersion.current) setDetail(next);
  }
  async function perform(action: () => Promise<void>) {
    if (performing.current) return false; performing.current = true;
    pausePolling.current = false;
    setError(''); setNotice(''); setBusy(true);
    try { await action(); return true; } catch (cause) { if (mounted.current) setError(errorText(cause)); return false; }
    finally { performing.current=false;pausePolling.current = true; if (mounted.current) setBusy(false); }
  }
  async function control(action:'pause'|'cancel'){
    if(!selected||controlBusy)return;setControlBusy(true);setError('');
    try{await apiClient.post(`${root}/conversations/${selected}/${action}`);setNotice(action==='pause'?'Đã tạm dừng. Bạn có thể tiếp tục từ phần đã làm.':'Đã kết thúc yêu cầu. Các thay đổi đã lưu được giữ lại.');await refresh();}
    catch(cause){setError(errorText(cause));}finally{setControlBusy(false);}
  }
  function respond(flow: NonNullable<typeof latestFlow>) {
    requestContext.current = flow.context ?? null;
    setComposerOpen(true);
    questionInput.current?.focus({preventScroll:true});
  }
  async function send(event: React.FormEvent) {
    event.preventDefault();
    await sendQuestion(question, true, requestContext.current ?? (needsReply || currentWork ? latestFlow?.context : undefined));
  }
  async function sendQuestion(submitted: string, clearDraft = true, messageContext:NiaContext & {media_summary?:true} = requestContext.current??{...(context.id?context:detail?.workflows.at(-1)?.context??context),read_only:false},profile='extended',workTarget?:NiaWorkContext,restoreToComposer=true,mediaReply?:NiaMediaReply) {
    if (!submitted.trim() || busy || activeWorkflow || loading || performing.current) return false;
    if (messageContext.media_summary && !workTarget) {
      messageContext = {...messageContext};
      delete messageContext.media_summary;
    }
    setDeskOpen(false);
    followLatest.current = true;
    scrollIntent.current=false;
    setSubmittedQuestion(submitted);
    const sameRecord = messageContext.id && messageContext.id === latestFlow?.context?.id &&
      messageContext.work_id === latestFlow.context.work_id;
    setSubmittedWork(workTarget ?? (sameRecord ? currentWork : null));
    if (clearDraft) setQuestion('');
    let restoreDraft = true;
    const accepted=await perform(async () => {
      const previous=detail?.workflows.at(-1)?.context;
      const id = await ensureConversation(workTarget?.title??submitted.trim().slice(0,100),!!workTarget&&(previous?.resource!==messageContext.resource||previous?.id!==messageContext.id||previous?.work_id!==messageContext.work_id||previous?.work_source!==messageContext.work_source));
      const signature = JSON.stringify({ question: submitted, context: messageContext, profile,...(mediaReply?{media_reply:mediaReply}:{}) });
      if (messageRetry.current?.signature !== signature) messageRetry.current = { signature, key: crypto.randomUUID() };
      const response = await apiClient.post<{ status: string }>(`${root}/conversations/${id}/messages`, { question: submitted, context: messageContext, profile, request_key: messageRetry.current.key,...(mediaReply?{media_reply:mediaReply}:{}) });
      // The accepted message is already in history, including failed runs.
      // Keep retries on that message instead of copying it into the composer.
      restoreDraft = false;
      requestContext.current=null;
      // A terminal failure can be retried as new work. Unknown HTTP outcomes keep
      // the same key so a lost response cannot duplicate a committed workflow.
      if (response.status !== 'running') messageRetry.current = null;
      await refresh(id);
      window.dispatchEvent(new Event('operations-inbox-changed'));
    });
    if (mounted.current) {
      if (restoreDraft&&restoreToComposer&&clearDraft) setQuestion(current => current.trim() ? current : submitted);
      if(restoreToComposer)focusOnOpen.current = true;
      setSubmittedQuestion(null);
      setSubmittedWork(null);
    }
    return accepted;
  }
  useEffect(()=>{if(!request||request.key===handledWorkRequest.current||!visible||loading||busy||activeWorkflow||!allowed)return;handledWorkRequest.current=request.key;onRequestHandled?.();void sendQuestion(request.question,false,request.context,'extended',request.work);},[request,visible,loading,busy,activeWorkflow,allowed]);
  function reviewBatch(batch: MediaBatch) {
    const target: NiaWorkContext = {
      title: mediaBatchLabel(batch), source_module: 'media', source_record_id: batch.id,
      route: '/media?batch_id=' + encodeURIComponent(batch.id)
    };
    void sendQuestion(mediaReviewRequest, false, {resource:'media', id:batch.id, read_only:true, media_summary:true}, 'extended', target);
  }
  function startNew() { setDeskOpen(false);if (selected) drafts.current[selected] = question; setSelected(''); setDetail(null); setQuestion(''); setError(''); setNotice(''); messageRetry.current = null; requestContext.current=null;sessionStorage.removeItem(storageKey); questionInput.current?.focus(); }
  function selectConversation(id: string) {
    setDeskOpen(false);
    if (id !== selected) {
      drafts.current[selected] = question;
      setQuestion(drafts.current[id] ?? ''); setSelected(id); setError(''); setNotice('');
      messageRetry.current = null;requestContext.current=null;
    }
    setHistoryOpen(false);
  }
  const canUseMedia = ['file.read', 'product_group.read', 'product_variant.read'].every(code => auth.permissions.includes(code));
  const expandedHref = context.resource === 'media' && context.id ? `/nia?media_batch_id=${encodeURIComponent(context.id)}` : context.resource ? `/nia?context_resource=${encodeURIComponent(context.resource)}${context.id?`&context_id=${encodeURIComponent(context.id)}`:''}` : '/nia';
  const canUpdate = editableNiaResources(auth.permissions).length>0;
  const hasContent = Boolean(detail?.workflows.length || detail?.proposals.length);
  const historyContent = <>
    <button type="button" className={styles.newChat} disabled={busy || loading} onClick={() => { startNew(); setHistoryOpen(false); }}><Plus size={17} />Cuộc trò chuyện mới</button>
    <div className={styles.historySearch}><Search size={16} /><input type="search" aria-label="Tìm cuộc trò chuyện" placeholder="Tìm cuộc trò chuyện" value={historyQuery} onChange={(event) => setHistoryQuery(event.target.value)} /></div>
    <nav className={styles.historyList} aria-label="Các cuộc trò chuyện">
      {conversations.filter((item) => item.title.toLocaleLowerCase('vi').includes(historyQuery.toLocaleLowerCase('vi'))).map((item) => <button key={item.id} type="button" disabled={busy || loading} aria-current={item.id === selected ? 'page' : undefined} onClick={() => selectConversation(item.id)}><MessageSquare size={16} /><span>{item.title}</span></button>)}
      {!conversations.length && <p>Chưa có cuộc trò chuyện.</p>}
    </nav>
  </>;
  function closeTask(){if(!taskTrigger.current?.getClientRects().length)focusOnOpen.current=true;if(task==='update')setActionTarget(null);setTask(null);}
  function openTask(mode: 'lookup' | 'update', fromComposer = false,target?:NiaActionTarget) {
    taskTrigger.current=document.activeElement instanceof HTMLElement?document.activeElement:null;
    if (fromComposer && composerMenu.current) { composerMenu.current.open = false; composerMenu.current.querySelector('summary')?.focus(); }
    setActionTarget(target??(context.id&&context.resource?{resource:context.resource,record:{id:context.id,label:'Nội dung đang mở'}}:null));
    setDeskOpen(false);setError(''); setTask(mode);
  }

  if (!allowed) return <p role="alert">Bạn chưa được cấp quyền sử dụng trợ lý.</p>;
  return <section className={`${styles.workspace} ${compact ? styles.compact : ''}`} aria-label="Không gian NIA" data-desk={deskOpen}>
    {!compact&&<nav className={styles.mobileDeskTabs} aria-label="Chế độ trợ lý"><button type="button" aria-pressed={deskOpen} onClick={()=>setDeskOpen(true)}>Cùng làm việc</button><button type="button" aria-pressed={!deskOpen} onClick={()=>setDeskOpen(false)}>Trao đổi</button></nav>}
    {!compact&&<aside className={styles.deskRail}><NiaWorkdesk workTitle={deskTitle} onNavigate={compact?onClose:undefined} context={context} permissions={auth.permissions} onLookup={()=>openTask('lookup')} onUpdate={()=>openTask('update')} onReviewBatch={reviewBatch}/></aside>}
    <div className={styles.chatMain}>
      <header className={styles.header}>
        <div className={styles.identity}><AssistantMascot state="idle" size={38} paused /><div className={styles.identityText}>{compact ? <h2>NIA</h2> : <h1>NIA</h1>}<span className={styles.connection} data-live={health?.configured !== false && health?.live_requests_enabled || undefined}>{connectionError ? 'Chưa kết nối hệ thống' : busy||activeWorkflow||sending ? 'Đang xử lý công việc' : !health ? 'Đang kết nối' : health.configured === false ? 'Thiếu cấu hình AI' : health.live_requests_enabled ? 'Sẵn sàng' : 'Chưa kết nối AI'}</span></div></div>
        <div className={styles.headerActions}><button type="button" className={styles.historyTrigger} aria-label="Mở lịch sử trò chuyện" onClick={() => setHistoryOpen(true)}><History size={18} /><span>Lịch sử</span></button><button type="button" aria-label="Tạo mới" disabled={busy || loading} onClick={startNew}><Plus size={18} /><span>Tạo mới</span></button>{compact && <><Link onClick={onClose} href={expandedHref} aria-label="Mở NIA toàn màn hình" title="Mở rộng cuộc trò chuyện"><ArrowUpRight size={18}/></Link><button type="button" onClick={onClose} aria-label="Đóng NIA"><X size={18}/></button></>}</div>
      </header>
      {compact&&<nav className={styles.deskTabs} aria-label="Chế độ trợ lý"><button type="button" aria-pressed={deskOpen} onClick={()=>setDeskOpen(true)}>Cùng làm việc</button><button type="button" aria-pressed={!deskOpen} onClick={()=>{focusOnOpen.current=true;setDeskOpen(false);}}>Trao đổi</button></nav>}
      {activeWork && (!showingDesk || activeWorkflow) && <section className={styles.workContext} aria-label="Công việc NIA đang hỗ trợ">
        <WorkIcon className={styles.workIcon} size={19} aria-hidden="true"/>
        <div className={styles.workHeading}><span>{activeWork.source_module==='page_content' ? 'Trang nội dung' : sourceLabels[activeWork.source_module]}{contentStatus && ` · ${contentStatus}`}</span><strong title={activeWork.title}>{activeWork.title}</strong></div>
        <Link href={activeWork.route} onClick={onClose}>{workLinks[activeWork.source_module]}<ArrowUpRight size={15}/></Link>
      </section>}
      {request&&activeWorkflow&&<p className={styles.queuedWork}>Tiếp theo: {request.work.title}</p>}
      {!activeWork&&context.resource === 'media' && context.id && <Link className={styles.contextLink} href={`/media?batch_id=${encodeURIComponent(context.id)}`}>Đang xem lượt ảnh này</Link>}
      <div ref={timeline} className={styles.timeline} onWheel={()=>{scrollIntent.current=true;}} onTouchMove={()=>{scrollIntent.current=true;}} onPointerDown={()=>{scrollIntent.current=true;}} onKeyDown={event=>{if(['ArrowUp','ArrowDown','PageUp','PageDown','Home','End'].includes(event.key))scrollIntent.current=true;}} onScroll={event => { if (showingDesk) return; const container=event.currentTarget,away=container.scrollHeight-container.clientHeight-container.scrollTop>80;if(scrollIntent.current)followLatest.current=!away||Math.abs(container.scrollTop-latestPosition(container))<24;setScrollAway(away&&!currentStepVisible(container)); }} aria-label={showingDesk ? "Cùng làm việc" : "Lịch sử công việc"} aria-busy={busy || loading} tabIndex={0}><div className={styles.timelineInner}>
        {loading && <div className={styles.loading} role="status"><span /><span /><span /><span className="sr-only">Đang tải cuộc trò chuyện…</span></div>}
        {compact&&deskOpen?<NiaWorkdesk workTitle={deskTitle} onNavigate={compact?onClose:undefined} context={context} permissions={auth.permissions} onLookup={()=>openTask('lookup')} onUpdate={()=>openTask('update')} onReviewBatch={reviewBatch}/>:<>
        {!hasContent&&!loading&&!sending&&<div className={styles.conversationEmpty}><AssistantMascot state="idle" size={56} label="Robot Songbot, trợ lý NIA"/><h2>Trao đổi về việc cần làm</h2><p>{context.id?'NIA sẽ dùng nội dung đang mở khi bạn gửi yêu cầu.':'Mô tả việc bạn muốn làm hoặc chọn một thao tác cùng NIA.'}</p></div>}
        {detail && <NiaConversation currentWork={currentWork} onRespond={respond} detail={detail} permissions={auth.permissions} busy={busy||activeWorkflow||sending} perform={perform} refresh={refresh} onNotice={setNotice} onRetry={(text, source) => void sendQuestion(text, false, source ?? context)} onReply={(text,source,reply)=>sendQuestion(text,false,source??context,'extended',undefined,false,reply)} onSelect={(resource, id, label) => openTask('update',false,{resource,record:{id,label}})} />}
        {sending && detail?.workflows.at(-1)?.question !== submittedQuestion && <div className={styles.userMessage}><p>{workQuestionLabel(questionLabel(submittedQuestion!), activeWork)}</p></div>}
        {sending && !activeWorkflow && latestFlow?.question !== submittedQuestion && <div className={styles.processing} role="status"><AssistantMascot state="thinking" size={36} paused /><span>Đang gửi yêu cầu…</span></div>}
      </>}
      </div></div>
      {connectionError&&<p role="alert" className={styles.error}>{connectionError}<button type="button" className={styles.retryMessage} disabled={loading} onClick={()=>setConnectionAttempt(value=>value+1)}>{loading?'Đang kết nối lại…':'Thử kết nối lại'}</button></p>}
      {error && !task && <p role="alert" className={styles.error}>{error}</p>}
      {notice && <p role="status" className={styles.notice}>{notice}</p>}
      {(sending||activeWorkflow)&&selected&&<div className={styles.taskControls} role="group" aria-label="Điều khiển công việc NIA"><span>Tiến độ được lưu khi tạm dừng.</span><button type="button" aria-label="Tạm dừng công việc" disabled={controlBusy} onClick={()=>void control('pause')}>Tạm dừng</button><button type="button" aria-label="Kết thúc yêu cầu" disabled={controlBusy} onClick={()=>void control('cancel')}>Kết thúc</button></div>}
      {(!compact||!deskOpen)&&<div className={styles.composerWrap}>
        {scrollAway && <button type="button" className={styles.latestButton} onClick={() => { followLatest.current = true;scrollIntent.current=false; if(timeline.current)timeline.current.scrollTo({ top: latestPosition(timeline.current), behavior: 'instant' }); setScrollAway(false); }}><ArrowDown size={16}/>Tin nhắn mới nhất</button>}
        {awaitingInput&&!composerOpen&&!question.trim()?<button type="button" className={styles.otherRequest} onClick={()=>{setComposerOpen(true);requestAnimationFrame(()=>questionInput.current?.focus());}}><MessageSquare size={16}/>Nhắn yêu cầu khác</button>:<form onSubmit={send} className={styles.composer}>
          <label className="sr-only" htmlFor={`${formId}-question`}>Nội dung cần hỗ trợ</label>
          <textarea ref={questionInput} id={`${formId}-question`} placeholder={sending ? 'Soạn sẵn câu tiếp theo…' : needsReply ? 'Nhập câu trả lời cho NIA…' : 'Nhắn cho NIA…'} value={question} onChange={(event) => setQuestion(event.target.value)} onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); if (question.trim() && !busy && !loading) event.currentTarget.form?.requestSubmit(); }
          }} maxLength={4000} rows={compact ? 1 : 2} required />
          <div className={styles.composerFooter}>
            <div className={styles.composerTools}><details ref={composerMenu} className={styles.composerMenu} onKeyDown={(event) => { if (event.key === 'Escape' && composerMenu.current?.open) { event.preventDefault(); event.stopPropagation(); composerMenu.current.open = false; composerMenu.current.querySelector('summary')?.focus(); } }}>
              <summary title="Tra cứu và cập nhật dữ liệu" role="button" aria-label="Thêm thao tác" aria-disabled={busy || loading} onClick={(event) => { if (busy || loading) event.preventDefault(); }}><Plus size={18}/><span>Công cụ</span></summary>
              <div className={styles.actionMenu}><button type="button" disabled={busy} onClick={()=>void perform(async()=>{const data=await apiClient.get<{items:typeof memories}>('/song-thanh/nia/memories');setMemories(data.items);setMemoryOpen(true);})}>Ghi nhớ của tôi</button><button type="button" disabled={busy || loading} onClick={() => openTask('lookup', true)}><Search size={17}/><span>Tra cứu</span></button>{canUpdate&&<button type="button" disabled={busy || loading} onClick={() => openTask('update', true)}><Pencil size={17}/><span>Cập nhật</span></button>}{auth.permissions.includes('file.read')&&<Link href="/files"><FileText size={17}/><span>Thư viện tệp</span></Link>}</div>
            </details>{canUseMedia && <Link onClick={compact?onClose:undefined} className={styles.mediaLink} href="/media" aria-label="Xử lý ảnh và PDF"><FileImage size={18}/><span>Ảnh/PDF</span></Link>}</div>
            {sending||activeWorkflow?<span className={styles.meta}>Đang xử lý…</span>:<button type="submit" className={styles.sendButton} disabled={busy || loading || !question.trim()} aria-label="Gửi NIA"><ArrowUp size={20} /><span>Gửi</span></button>}
          </div>
        </form>}
      </div>}
      {compact&&deskOpen&&<button type="button" className={styles.askDesk} onClick={()=>{setDeskOpen(false);requestAnimationFrame(()=>questionInput.current?.focus());}}><MessageSquare size={18}/>Trao đổi với NIA<ArrowRight size={17}/></button>}
    </div>
    <Modal open={memoryOpen} title="Ghi nhớ của tôi" onClose={()=>setMemoryOpen(false)}><div className={styles.taskForm}>{memories.length?memories.map(item=><article key={item.id}><strong>{item.title}</strong><p>{item.body}</p><p className={styles.meta}>Hết hạn {new Date(item.expires_at).toLocaleDateString('vi-VN')}</p><button type="button" disabled={busy} onClick={()=>void perform(async()=>{await apiClient.post(`${root}/memories/${item.id}/revoke`,{version:item.version});setMemories(items=>items.filter(row=>row.id!==item.id));})}>Thu hồi ghi nhớ</button></article>):<p>Chưa có ghi nhớ còn hiệu lực trong quyền hiện tại.</p>}</div></Modal>
    <Modal open={historyOpen} title="Lịch sử trò chuyện" onClose={() => setHistoryOpen(false)} panelClassName="max-w-md" bodyClassName={styles.historyModal}>{historyContent}</Modal>
    {task&&<NiaTaskPanel mode={task} onClose={closeTask} permissions={auth.permissions} busy={busy||activeWorkflow||loading} error={error} target={actionTarget}
      onAsk={(text,source)=>{if(busy||activeWorkflow||loading||performing.current)return Promise.resolve(false);requestContext.current=source;closeTask();return sendQuestion(text,false,source,'extended');}}/>}
  </section>;
}

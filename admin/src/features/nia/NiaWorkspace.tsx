'use client';

import Link from 'next/link';
import { useEffect, useId, useRef, useState } from 'react';
import { useAuthState } from '@/features/auth/useAuthState';
import { ApiClientError, apiClient } from '@/lib/api-client';
import type { NiaDetail, NiaEvidence, NiaTool } from './nia.types';
import { NiaEvidencePanel } from './NiaEvidencePanel';
import styles from './nia.module.css';
import {canReadOperationsSource,sourceLabels,type WorkSource} from '@/features/operations/operations.types';
import {RelationActionPicker} from '@/components/form/ReferencePickers';

const root = '/song-thanh/nia';
const statuses: Record<string, string> = { running: 'Đang xử lý', completed: 'Hoàn tất', failed: 'Chưa hoàn tất', cancelled: 'Đã dừng', awaiting_confirmation: 'Chờ xác nhận' };
function errorText(error: unknown) { return error instanceof ApiClientError ? `${error.serverMessage} (${error.code})` : error instanceof Error ? error.message : 'Chưa thể xử lý. Hãy thử lại.'; }
function valueText(value: unknown) { return value == null ? 'Chưa có' : typeof value === 'string' ? value : JSON.stringify(value, null, 2); }

export function NiaWorkspace({ compact = false, context = {} }: { compact?: boolean; context?: { resource?: string; id?: string } }) {
  const auth = useAuthState();
  const formId = useId();
  const [conversations, setConversations] = useState<{ id: string; title: string }[]>([]);
  const [selected, setSelected] = useState('');
  const [detail, setDetail] = useState<NiaDetail | null>(null);
  const [tools, setTools] = useState<NiaTool[]>([]);
  const [health, setHealth] = useState<{ provider: string; live_requests_enabled: boolean } | null>(null);
  const [question, setQuestion] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [toolName, setToolName] = useState('navigation_find');
  const [reportFrom,setReportFrom]=useState(''),[reportTo,setReportTo]=useState('');
  const [operationsSource,setOperationsSource]=useState(''),[operationsArchive,setOperationsArchive]=useState('active');
  const [metricGroup,setMetricGroup]=useState(context.resource==='product'?context.id??'':''),[metricGroupName,setMetricGroupName]=useState('Nhóm trong ngữ cảnh');
  const [query, setQuery] = useState('');
  const [targetId, setTargetId] = useState(context.id ?? '');
  const [resource, setResource] = useState(['quote', 'contact', 'product','variant'].includes(context.resource ?? '') ? context.resource! : 'quote');
  const [operation, setOperation] = useState('note');
  const [value, setValue] = useState('');
  const [attributeName,setAttributeName]=useState(''),[addIfMissing,setAddIfMissing]=useState(false);
  const [stateValue, setStateValue] = useState('in_progress');
  const messageRetry = useRef<{ signature: string; key: string } | null>(null);
  const proposalRetry = useRef<{ signature: string; key: string } | null>(null);
  const performing=useRef(false);
  const mounted = useRef(true);
  const detailVersion = useRef(0);
  const actionForm = useRef<HTMLDetailsElement>(null);
  const pausePolling = useRef(false);
  const allowed = auth.permissions.includes('ai.use');
  const permissionRevision = [...auth.roles].sort().join('|') + ':' + [...auth.permissions].sort().join('|');
  const storageKey = `nia-conversation:${auth.user?.id ?? ''}`;

  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useEffect(() => {
    if (!auth.hydrated || !allowed) { setLoading(false); return; }
    let active = true;
    setLoading(true);
    Promise.all([apiClient.get<{ items: { id: string; title: string }[] }>(`${root}/conversations`), apiClient.get<{ items: NiaTool[] }>(`${root}/tools`), apiClient.get<{ provider: string; live_requests_enabled: boolean }>(`${root}/health`)])
      .then(([history, catalog, status]) => {
        if (!active) return;
        setConversations(history.items); setTools(catalog.items); setHealth(status);
        const previous = sessionStorage.getItem(storageKey);
        if (previous && history.items.some((item) => item.id === previous)) setSelected(previous);
      }).catch((cause) => { if (active) setError(errorText(cause)); }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [auth.hydrated, allowed, storageKey, permissionRevision]);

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
    if (!busy || !selected) return;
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
  }, [busy, selected, permissionRevision]);

  async function ensureConversation() {
    if (selected) return selected;
    const created = await apiClient.post<{ id: string; title: string }>(`${root}/conversations`, { title: question.trim().slice(0, 100) || 'Công việc mới' });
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
    if(performing.current)return;performing.current=true;
    pausePolling.current = false;
    setError(''); setNotice(''); setBusy(true);
    try { await action(); } catch (cause) { if (mounted.current) setError(errorText(cause)); }
    finally { performing.current=false;pausePolling.current = true; if (mounted.current) setBusy(false); }
  }
  async function send(event: React.FormEvent) {
    event.preventDefault();
    await perform(async () => {
      const id = await ensureConversation();
      const signature = JSON.stringify({ question, context });
      if (messageRetry.current?.signature !== signature) messageRetry.current = { signature, key: crypto.randomUUID() };
      const response = await apiClient.post<{ status: string }>(`${root}/conversations/${id}/messages`, { question, context, request_key: messageRetry.current.key });
      // A terminal failure can be retried as new work. Unknown HTTP outcomes keep
      // the same key so a lost response cannot duplicate a committed workflow.
      if (response.status !== 'running') messageRetry.current = null;
      await refresh(id);
      if (response.status === 'completed' || response.status === 'awaiting_confirmation') { setQuestion(''); messageRetry.current = null; }
    });
  }
  function startNew() { setSelected(''); setDetail(null); setError(''); setNotice(''); sessionStorage.removeItem(storageKey); }
  const canPrepare = resource==='variant'?['product_variant.read','product_variant.update'].every(code=>auth.permissions.includes(code)):auth.permissions.includes(resource === 'product' ? 'product_group.update' : operation === 'note' ? `${resource}_note.create` : `${resource}.${operation === 'assignment' ? 'assign' : 'update_status'}`);

  if (!allowed) return <p role="alert">Bạn cần quyền sử dụng NIA. Quản trị viên có thể cấp quyền ai.use cùng các quyền nghiệp vụ cần thiết.</p>;
  return <section className={`${styles.workspace} ${compact ? styles.compact : ''}`} aria-label="Không gian NIA">
    <header className={styles.header}>
      <div><h1>NIA</h1><p>Trợ lý công việc Song Thành</p></div>
      <span className={styles.badge}>{health?.provider === 'mock' ? 'Mock · 0 token API' : health?.live_requests_enabled ? 'AI API' : 'AI thật đang khóa'}</span>
    </header>
    <p className={styles.info}>{health?.provider === 'mock' ? 'Phản hồi mô phỏng xác định trước. Công cụ nghiệp vụ vẫn đọc và cập nhật dữ liệu thật theo quyền của bạn.' : 'Thông tin gửi tới nhà cung cấp được giới hạn theo quyền. Mọi thao tác ghi cần bạn xác nhận.'}</p>
    {error && <p role="alert" className={styles.error}>{error}</p>}
    {notice && <p role="status" className={styles.notice}>{notice}</p>}
    <div className={styles.history}>
      <label htmlFor={`${formId}-history`}>Công việc</label>
      <select id={`${formId}-history`} value={selected} onChange={(event) => setSelected(event.target.value)} disabled={busy}>
        <option value="">Công việc mới</option>{conversations.map((item) => <option key={item.id} value={item.id}>{item.title}</option>)}
      </select>
      <button type="button" onClick={startNew} disabled={busy}>Tạo mới</button>
    </div>
    {loading && <p role="status">Đang tải công việc…</p>}
    <div className={styles.timeline} aria-label="Lịch sử công việc" aria-busy={busy}>
      {!detail?.workflows.length && !loading && <p className={styles.empty}>Hỏi về công việc hoặc chọn “Đọc dữ liệu” để tra cứu qua công cụ được cấp quyền.</p>}
      {detail?.workflows.map((flow) => {
        const canRead = (item: NiaEvidence) => item.required_permissions.every((code) => auth.permissions.includes(code));
        const hidden = flow.evidence.some((item) => !canRead(item));
        const result = hidden ? { kind: 'insufficient', answer: 'Quyền đã thay đổi. Hãy đọc lại nguồn được cấp quyền.', source_ids: [] } : flow.result;
        return <article key={flow.id} className={styles.turn}>
        <p className={styles.question}>{flow.question}</p>
        <p className={styles.meta}>{statuses[flow.status] ?? flow.status}{flow.needs_refresh || hidden ? ' · Cần đọc lại nguồn' : ''}</p>
        {result && <><span className={styles.badge}>{result.kind === 'insufficient' ? 'Thiếu thông tin/chưa đủ căn cứ' : result.kind === 'source' ? 'Kết quả nghiệp vụ' : 'Bản nháp do AI đề xuất'}</span><p className={styles.answer}>{result.answer}</p></>}
        {flow.error_code && <p role="alert" className={styles.error}>Công việc chưa hoàn tất: {flow.error_code}. Nội dung nhập được giữ để bạn thử lại.</p>}
        {flow.steps.length > 0 && <ol className={styles.steps}>{flow.steps.map((step) => <li key={step.id}>{step.tool_name} · {step.status === 'completed' ? 'Đã đọc' : 'Lỗi'}</li>)}</ol>}
        {flow.evidence.filter(canRead).map((item) => <NiaEvidencePanel key={item.evidence_id} item={item} onSelect={compact ? undefined : (nextResource, id) => {
          setResource(nextResource); setTargetId(id); setOperation('note');
          if (actionForm.current) { actionForm.current.open = true; actionForm.current.scrollIntoView({ block: 'nearest' }); }
        }} />)}
        {result && <div className={styles.actions}>
          <button type="button" onClick={() => void perform(async () => { await navigator.clipboard.writeText(result.answer); setNotice('Đã sao chép.'); })}>Sao chép</button>
          <button type="button" disabled={busy} onClick={() => void perform(async () => { await apiClient.post(`${root}/workflows/${flow.id}/feedback`, { rating: 'helpful' }); setNotice('Đã lưu phản hồi.'); })}>Hữu ích</button>
          <button type="button" disabled={busy} onClick={() => void perform(async () => { await apiClient.post(`${root}/workflows/${flow.id}/feedback`, { rating: 'incorrect' }); setNotice('Đã ghi nhận cần kiểm tra.'); })}>Cần kiểm tra</button>
        </div>}
      </article>; })}
      {detail?.proposals.filter((proposal) => proposal.required_permissions.every((code) => auth.permissions.includes(code))).map((proposal) => <article key={proposal.id} className={styles.proposal} aria-label="Đề xuất thay đổi">
        <h2>Xem trước thay đổi</h2><p className={styles.meta}>{proposal.spec.resource} · {proposal.spec.target_id} · {proposal.preview.field}</p>
        {proposal.preview.model_code&&<p className={styles.question}>Model hãng: {proposal.preview.model_code}</p>}
        <div className={styles.diff}><div><strong>Trước</strong><pre>{valueText(proposal.preview.before)}</pre></div><div><strong>Sau</strong><pre>{valueText(proposal.preview.after)}</pre></div></div>
        <p>{proposal.preview.warning}</p><p className={styles.meta}>Hết hạn {new Date(proposal.expires_at).toLocaleString('vi-VN')} · {proposal.status === 'completed' ? 'Đã thực hiện' : proposal.status === 'cancelled' ? 'Đã hủy' : 'Chờ bạn xác nhận'}</p>
        {proposal.result?.state === 'pending_review' && <p>{proposal.result.review_status==='published'?'Bản sửa đã được công bố.':proposal.result.review_status==='rejected'?'Bản sửa đã bị từ chối; dữ liệu công bố giữ nguyên.':proposal.result.review_status==='unavailable'?'Cần kiểm tra trạng thái bản sửa.':'Đã lưu bản sửa chờ duyệt.'} {auth.permissions.includes('product_group.read')?<Link href={`/product-groups/${proposal.result.product_group_id||proposal.spec.target_id}`}>Xem danh sách bản sửa sản phẩm</Link>:proposal.spec.resource==='variant'&&<Link href={`/product-variants/${proposal.spec.target_id}`}>Mở model</Link>}</p>}
        {proposal.status === 'pending' && <div className={styles.actions}>
          <button type="button" className={styles.primary} disabled={busy} onClick={() => void perform(async () => { const outcome = await apiClient.post<{ result?: { state?: string } }>(`${root}/actions/${proposal.id}/confirm`); await refresh(); setNotice(outcome.result?.state === 'pending_review' ? 'Đã lưu bản sửa chờ duyệt; bản đang công bố giữ nguyên.' : 'Đã xác nhận và lưu thay đổi.'); })}>Xác nhận thay đổi</button>
          <button type="button" disabled={busy} onClick={() => void perform(async () => { await apiClient.post(`${root}/actions/${proposal.id}/cancel`); await refresh(); })}>Hủy đề xuất</button>
        </div>}
      </article>)}
    </div>
    <form onSubmit={send} className={styles.composer}>
      <label htmlFor={`${formId}-question`}>Nội dung cần hỗ trợ</label>
      <textarea id={`${formId}-question`} value={question} onChange={(event) => setQuestion(event.target.value)} maxLength={4000} rows={compact ? 2 : 3} required disabled={busy} />
      <div className={styles.actions}><button className={styles.primary} disabled={busy || !question.trim()}>{busy ? 'Đang xử lý…' : 'Gửi NIA'}</button>
        {busy && selected && <button type="button" onClick={() => void apiClient.post(`${root}/conversations/${selected}/cancel`).then(() => setNotice('Đã yêu cầu dừng.')).catch((cause) => setError(errorText(cause)))}>Dừng công việc</button>}
      </div>
    </form>
    <details className={styles.toolbox}>
      <summary>Đọc dữ liệu qua công cụ</summary>
      <form onSubmit={(event) => { event.preventDefault(); void perform(async () => { const id = await ensureConversation(); await apiClient.post(`${root}/conversations/${id}/tools`, { name: toolName, arguments: toolName==='product_metrics'?{from:reportFrom||null,to:reportTo||null,product_group_id:metricGroup||null}:toolName==='operations_metrics'?{source:operationsSource||null,deleted_scope:operationsArchive}:toolName.endsWith('_request_metrics')?{from:reportFrom||null,to:reportTo||null}:{ q: query || null, id: targetId || null, limit: 5 } }); await refresh(id); }); }}>
        <label htmlFor={`${formId}-tool`}>Công cụ</label><select id={`${formId}-tool`} value={toolName} onChange={(event) => setToolName(event.target.value)}>{tools.filter((tool) => !['prepare_action', 'media_prepare_analysis','variant_prepare_update'].includes(tool.name)).map((tool) => <option key={tool.name} value={tool.name}>{tool.name} — {tool.description}</option>)}</select>
        {toolName==='product_metrics'&&<fieldset className="min-w-0 space-y-2"><legend className="text-sm font-medium">Nhóm sản phẩm cho số liệu NIA</legend><RelationActionPicker kind="productGroup" variant="secondary" actionLabel="Lọc" buttonLabel="Chọn nhóm cho số liệu NIA" onSelect={(id,item)=>{setMetricGroup(id);setMetricGroupName(typeof item.name==='string'?item.name:'Nhóm sản phẩm đã chọn');}}/>{metricGroup&&<div className="flex min-w-0 flex-wrap items-center gap-2 text-sm"><span className="min-w-0 [overflow-wrap:anywhere]">{metricGroupName}</span><button type="button" onClick={()=>setMetricGroup('')}>Bỏ nhóm số liệu NIA</button></div>}<p className="text-xs">Để trống đọc tất cả nhóm được phép, tối đa 20 nhóm mỗi bản trích; không gửi yêu cầu hay thông tin khách hàng.</p></fieldset>}
        {toolName==='operations_metrics'?<><label htmlFor={`${formId}-operations-source`}>Phân hệ số liệu NIA</label><select id={`${formId}-operations-source`} value={operationsSource} onChange={event=>setOperationsSource(event.target.value)}><option value="">Tất cả phân hệ được phép</option>{(Object.keys(sourceLabels)as WorkSource[]).filter(source=>canReadOperationsSource(auth.permissions,source)).map(source=><option key={source} value={source}>{sourceLabels[source]}</option>)}</select><label htmlFor={`${formId}-operations-archive`}>Lưu trữ số liệu NIA</label><select id={`${formId}-operations-archive`} value={operationsArchive} onChange={event=>setOperationsArchive(event.target.value)}><option value="active">Chưa lưu trữ</option><option value="deleted">Đã lưu trữ</option><option value="all">Cả hai</option></select><p>Mọi ngày tạo, theo trạng thái hiện tại và trách nhiệm của bạn. NIA chỉ đọc số tổng hợp, không gửi bản ghi nguồn hay danh sách nhân sự.</p></>:(toolName.endsWith('_request_metrics')||toolName==='product_metrics')?<><label htmlFor={`${formId}-report-from`}>Từ ngày báo cáo</label><input id={`${formId}-report-from`} type="date" value={reportFrom} onChange={event=>setReportFrom(event.target.value)}/><label htmlFor={`${formId}-report-to`}>Đến ngày báo cáo</label><input id={`${formId}-report-to`} type="date" value={reportTo} onChange={event=>setReportTo(event.target.value)}/><p>Để trống dùng 30 ngày gần nhất. Chỉ tổng hợp nguồn đang được cấp quyền, không gửi danh sách khách hàng.</p></>:<><label htmlFor={`${formId}-query`}>Từ khóa</label><input id={`${formId}-query`} value={query} onChange={(event) => setQuery(event.target.value)} maxLength={120} /><label htmlFor={`${formId}-id`}>ID bản ghi (nếu công cụ yêu cầu)</label><input id={`${formId}-id`} value={targetId} onChange={(event) => setTargetId(event.target.value)} /></>}
        <button disabled={busy} className={styles.primary}>Đọc dữ liệu</button>
      </form>
    </details>
    {!compact && <details ref={actionForm} className={styles.toolbox}>
      <summary>Chuẩn bị thao tác có xác nhận</summary>
      <form onSubmit={(event) => { event.preventDefault(); void perform(async () => {
        const id = await ensureConversation();
        const spec = { resource, target_id: targetId, operation: resource === 'variant'?'attribute':resource === 'product' ? 'description' : operation, value: resource==='variant'?{attribute_name:attributeName,attribute_value:value,add_if_missing:addIfMissing}:resource === 'product' || operation === 'note' ? value : operation === 'status' ? stateValue : value.trim() ? Number(value) : null };
        const signature = JSON.stringify({ id, spec });
        if (proposalRetry.current?.signature !== signature) proposalRetry.current = { signature, key: crypto.randomUUID() };
        await apiClient.post(`${root}/conversations/${id}/proposals`, { ...spec, request_key: proposalRetry.current.key });
        await refresh(id); proposalRetry.current = null;
      }); }}>
        <label htmlFor={`${formId}-resource`}>Đối tượng</label><select disabled={busy} id={`${formId}-resource`} value={resource} onChange={(event) => setResource(event.target.value)}><option value="quote">Yêu cầu báo giá</option><option value="contact">Liên hệ</option><option value="product">Bản sửa mô tả sản phẩm</option><option value="variant">Một thuộc tính của model</option></select>
        <label htmlFor={`${formId}-target`}>ID đối tượng cần thay đổi</label><input disabled={busy} id={`${formId}-target`} value={targetId} onChange={(event) => setTargetId(event.target.value)} required />
        {!['product','variant'].includes(resource) && <><label htmlFor={`${formId}-operation`}>Thao tác</label><select disabled={busy} id={`${formId}-operation`} value={operation} onChange={(event) => setOperation(event.target.value)}><option value="note">Thêm ghi chú nội bộ</option><option value="status">Đổi trạng thái</option><option value="assignment">Phân công (ID nhân viên)</option></select></>}
        {resource==='variant'&&<><label htmlFor={`${formId}-attribute`}>Tên thuộc tính đúng như trong model</label><input disabled={busy} id={`${formId}-attribute`} value={attributeName} onChange={event=>setAttributeName(event.target.value)} maxLength={128} required/><label><input type="checkbox" checked={addIfMissing} disabled={busy} onChange={event=>setAddIfMissing(event.target.checked)}/>Thêm khi model chưa có thuộc tính này. Giá trị trống không phải lệnh xóa.</label></>}
        <label htmlFor={`${formId}-value`}>Nội dung mới</label>
        {!['product','variant'].includes(resource) && operation === 'status' ? <select disabled={busy} id={`${formId}-value`} value={stateValue} onChange={(event) => setStateValue(event.target.value)}><option value="new">Mới</option><option value="in_progress">Đang xử lý</option><option value="done">Đã xử lý</option><option value="spam">Spam</option><option value="invalid">Không hợp lệ</option></select>
          : <textarea disabled={busy} id={`${formId}-value`} value={value} onChange={(event) => setValue(event.target.value)} rows={3} maxLength={resource==='variant'?4000:2000} required={['product','variant'].includes(resource)||operation !== 'assignment'} />}
        {!canPrepare && <p>Bạn chưa có quyền cho thao tác đang chọn.</p>}
        <button disabled={busy || !canPrepare} className={styles.primary}>Tạo bản xem trước</button>
      </form>
    </details>}
    {compact && <Link className={styles.fullLink} href="/nia">Mở không gian NIA đầy đủ</Link>}
  </section>;
}

'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/Button';
import { Select } from '@/components/ui/Select';
import { ConfirmDialog } from '@/components/feedback/ConfirmDialog';
import { FormFeedback } from '@/components/form/FormFeedback';
import { apiClient } from '@/lib/api-client';
import { canonicalDisplay, factStatus, scopeLabel, sourceKindLabel, technicalReason, technicalRoot, type RulePreview, type TechnicalCatalogItem, type TechnicalFact, type TechnicalRule } from './technicalSpecTypes';

export function TechnicalRuleReview({ rule, variantId, facts, catalog, canReview, canWrite, onChanged, onRevise }: {
  rule: TechnicalRule; variantId: string; facts: TechnicalFact[]; catalog: TechnicalCatalogItem[];
  canReview: boolean; canWrite: boolean; onChanged: () => void; onRevise: () => void;
}) {
  const [source, setSource] = useState('');
  const [preview, setPreview] = useState<RulePreview | null>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [decision, setDecision] = useState<'approved' | 'rejected' | 'toggle' | null>(null);
  const root = `${technicalRoot}/variants/${variantId}/alias-rules/${rule.id}`;
  const selected = facts.find((fact) => `${fact.source.kind}:${fact.source.id}` === source);
  async function loadPreview() {
    if (!selected || busy) return;
    setBusy(true); setError(null); setPreview(null);
    try { setPreview(await apiClient.get<RulePreview>(`${root}/preview?source_kind=${selected.source.kind}&source_id=${selected.source.id}`)); }
    catch (cause) { setError(cause); } finally { setBusy(false); }
  }
  async function submit() {
    if (!decision || busy || (decision !== 'toggle' && !preview)) return;
    setBusy(true); setError(null);
    try {
      if (decision === 'toggle') await apiClient.post(`${technicalRoot}/alias-rules/${rule.id}/activity`, { is_active: !rule.is_active, expected_epoch: rule.activation_epoch });
      else await apiClient.post(`${root}/decision`, { decision, source_kind: preview!.source.kind, source_id: preview!.source.id, expected_review_key: preview!.expected_review_key, reason: reason.trim() || undefined });
      setDecision(null); onChanged();
    } catch (cause) { setDecision(null); setError(cause); setPreview(null); }
    finally { setBusy(false); }
  }
  return <article className="mt-3 min-w-0 rounded-sm border border-border p-3" aria-label={`Quy tắc ${rule.alias} phiên bản ${rule.version}`}>
    <h4 className="break-words text-sm font-semibold">{rule.alias} · Phiên bản {rule.version} · {rule.status === 'draft' ? 'Chờ duyệt' : rule.status === 'rejected' ? 'Bị từ chối' : rule.is_active ? 'Đang áp dụng' : 'Đã tắt'}</h4>
    <p className="mt-2 text-sm">{catalog.find((item) => item.key === rule.canonical_key)?.label} · {rule.unit ? `Đơn vị bổ sung: ${rule.unit}` : 'Đơn vị từ dữ liệu gốc'}</p>
    <p className="mt-1 text-xs text-muted-foreground">{scopeLabel[rule.scope.brand_id && rule.scope.category_id ? 'brand_category' : rule.scope.brand_id ? 'brand' : 'category']} · {sourceKindLabel[rule.scope.source_kind]} · Tác giả: {rule.author_name || 'Chưa có tên hiển thị'}</p>
    {rule.review_reason && <p className="mt-2 text-sm">Lý do xử lý: {rule.review_reason}</p>}
    <FormFeedback error={error} context="module-action" />
    {canWrite && rule.status !== 'draft' && <Button type="button" size="sm" variant="secondary" className="mt-3" onClick={onRevise}>Đề xuất phiên bản mới</Button>}
    {canReview && rule.status === 'approved' && <Button type="button" size="sm" variant="secondary" className="ml-2 mt-3" disabled={busy} onClick={() => setDecision('toggle')}>{rule.is_active ? 'Tắt quy tắc' : 'Bật lại quy tắc'}</Button>}
    {rule.status === 'draft' && <div className="mt-3 space-y-3">
      <label className="block text-sm">Đối chiếu nguồn mẫu<Select aria-label="Đối chiếu nguồn mẫu" value={source} disabled={busy} onChange={(event) => { setSource(event.target.value); setPreview(null); }}><option value="">Chọn nguồn để xem trước</option>{facts.filter((fact) => fact.source.kind === rule.scope.source_kind).map((fact) => <option key={fact.source.id} value={`${fact.source.kind}:${fact.source.id}`}>{fact.source.label} = {fact.source.value.slice(0, 80)}</option>)}</Select></label>
      <Button type="button" size="sm" variant="secondary" disabled={busy || !selected} onClick={() => void loadPreview()}>Xem diễn giải quy tắc</Button>
      {preview && <div className="rounded-sm bg-surface p-3 text-sm" role="status"><p className="whitespace-pre-wrap break-words">Gốc: {preview.source.label} = {preview.source.value}</p><p className="mt-1">Nếu duyệt: {canonicalDisplay(preview.interpreted)}</p><p className="mt-1">{factStatus[preview.interpreted.status]}</p>{preview.interpreted.reasons.map((item) => <p key={item}>{technicalReason(item)}</p>)}<p className="mt-2 text-xs">Đây là bản xem trước quy tắc, chưa xác minh nguồn.</p></div>}
      {canReview && <><label className="block text-sm">Lý do xử lý quy tắc<textarea rows={2} maxLength={2000} value={reason} onChange={(event) => setReason(event.target.value)} className="mt-1 w-full rounded-sm border border-border bg-panel p-2" /></label><div className="flex flex-wrap gap-2"><Button type="button" size="sm" disabled={busy || !preview?.is_complete || preview.interpreted.status !== 'candidate'} onClick={() => setDecision('approved')}>Duyệt quy tắc theo bản đối chiếu</Button><Button type="button" size="sm" variant="secondary" disabled={busy || !preview || !reason.trim()} onClick={() => setDecision('rejected')}>Từ chối quy tắc</Button></div></>}
    </div>}
    <ConfirmDialog open={!!decision} title={decision === 'toggle' ? 'Thay đổi áp dụng quy tắc?' : decision === 'approved' ? 'Duyệt cách diễn giải đã đối chiếu?' : 'Từ chối quy tắc?'} description={`Quy tắc “${rule.alias}”, phiên bản ${rule.version}. ${decision === 'approved' ? 'Phiên bản cũ trong cùng nhóm sẽ ngừng áp dụng. Các nguồn vẫn cần được kiểm chứng riêng.' : 'Backend kiểm tra lại quyền và phiên bản trước khi ghi lịch sử xử lý.'}`} confirmLabel="Xác nhận xử lý quy tắc" tone="primary" pending={busy} onConfirm={() => void submit()} onClose={() => setDecision(null)} />
  </article>;
}

'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/feedback/ConfirmDialog';
import { FormFeedback } from '@/components/form/FormFeedback';
import { apiClient } from '@/lib/api-client';
import { canonicalDisplay, factStatus, sourceKindLabel, technicalReason, technicalRoot, type TechnicalCatalogItem, type TechnicalFact } from './technicalSpecTypes';

export function TechnicalFactRow({ fact, variantId, catalog, canReview, complete, onChanged }: {
  fact: TechnicalFact; variantId: string; catalog: TechnicalCatalogItem[]; canReview: boolean; complete: boolean; onChanged: () => void;
}) {
  const [ack, setAck] = useState(false);
  const [reason, setReason] = useState('');
  const [decision, setDecision] = useState<'verified' | 'rejected' | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [requestKey, setRequestKey] = useState<string | null>(null);
  const label = catalog.find((item) => item.key === fact.parsed.key)?.label ?? fact.parsed.display_label;
  async function submit() {
    if (!decision || busy) return;
    setBusy(true); setError(null);
    const key = requestKey || crypto.randomUUID(); setRequestKey(key);
    try {
      await apiClient.post(`${technicalRoot}/variants/${variantId}/reviews`, { source_kind: fact.source.kind, source_id: fact.source.id,
        expected_review_key: fact.review_key, decision, reason: reason.trim() || undefined, request_key: key });
      setDecision(null); setAck(false); setRequestKey(null); onChanged();
    } catch (cause) { setError(cause); setDecision(null); }
    finally { setBusy(false); }
  }
  return <article className="min-w-0 rounded-sm border border-border p-3" aria-label={`Nguồn ${fact.source.label}`}>
    <div className="flex flex-wrap items-start justify-between gap-2"><h4 className="break-words font-semibold">{fact.source.label}</h4><span className="rounded-sm bg-surface px-2 py-1 text-xs font-medium">{factStatus[fact.status]}</span></div>
    <p className="mt-1 text-xs text-muted-foreground">{sourceKindLabel[fact.source.kind]}</p>
    <dl className="mt-3 grid gap-3 text-sm sm:grid-cols-2"><div className="min-w-0"><dt className="text-muted-foreground">Dữ liệu gốc</dt><dd className="mt-1 whitespace-pre-wrap break-words">{fact.source.value || 'Trống'}</dd></div><div className="min-w-0"><dt className="text-muted-foreground">{label || 'Cách diễn giải'}</dt><dd className="mt-1 break-words">{canonicalDisplay(fact.parsed)}</dd></div></dl>
    {fact.parsed.reasons.length > 0 && <p className="mt-2 text-sm text-muted-foreground">{fact.parsed.reasons.map(technicalReason).join(' ')}</p>}
    {fact.parsed.rule_version != null && <p className="mt-2 text-xs text-muted-foreground">Áp dụng quy tắc có phạm vi, phiên bản {fact.parsed.rule_version}.</p>}
    {fact.review && <p className="mt-2 text-xs text-muted-foreground">Lần xử lý gần nhất: {new Date(fact.review.reviewed_at).toLocaleString('vi-VN')}</p>}
    {canReview && <details className="mt-3 border-t border-border pt-3"><summary className="cursor-pointer text-sm font-medium">Kiểm chứng nguồn này</summary>
      <label className="mt-3 flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" checked={ack} disabled={busy} onChange={(event) => { setAck(event.target.checked); setRequestKey(null); }} /><span>Tôi đã đối chiếu nguồn gốc, đúng model và đơn vị của dữ liệu này.</span></label>
      <label className="mt-3 block text-sm">Ghi chú kiểm chứng<textarea value={reason} maxLength={2000} rows={2} disabled={busy} className="mt-1 w-full rounded-sm border border-border bg-panel p-2" onChange={(event) => { setReason(event.target.value); setRequestKey(null); }} /></label>
      <FormFeedback error={error} context="module-action" />
      <div className="mt-3 flex flex-wrap gap-2"><Button type="button" size="sm" disabled={busy || !ack || !complete || fact.parsed.status !== 'candidate' || fact.status === 'verified'} onClick={() => setDecision('verified')}>Xác minh nguồn</Button><Button type="button" size="sm" variant="secondary" disabled={busy || !ack || !reason.trim() || fact.status === 'rejected'} onClick={() => setDecision('rejected')}>Loại nguồn có lý do</Button></div>
      <p className="mt-2 text-xs text-muted-foreground">Dấu xác minh gắn với phiên bản nguồn hiện tại. Thay đổi dữ liệu, model, trạng thái công bố hoặc quy tắc sẽ yêu cầu kiểm chứng lại.</p>
    </details>}
    <ConfirmDialog open={!!decision} title={decision === 'verified' ? 'Xác minh nguồn đã đối chiếu?' : 'Loại nguồn khỏi căn cứ kỹ thuật?'} description={`Nguồn: ${fact.source.label} = ${fact.source.value}. ${decision === 'verified' ? 'Dữ liệu gốc được giữ nguyên; lịch sử xác minh được ghi riêng.' : 'Cần ghi rõ lý do. Dữ liệu gốc và lịch sử vẫn được giữ.'}`} confirmLabel={decision === 'verified' ? 'Xác nhận xác minh nguồn' : 'Xác nhận loại nguồn'} tone="primary" pending={busy} onClose={() => setDecision(null)} onConfirm={() => void submit()} />
  </article>;
}

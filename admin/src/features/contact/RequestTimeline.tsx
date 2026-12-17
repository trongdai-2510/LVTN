'use client';

import { CollapsibleSection } from '@/components/ui/CollapsibleSection';
import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Textarea } from '@/components/ui/Textarea';
import { apiClient } from '@/lib/api-client';
import { formatAdminError } from '@/lib/admin-error-messages';
import { formatDate } from '@/lib/formatters';
import type {RequestWriteGate} from './requestWriteGate';

type Event = { id: string; type: string; sequence: string; occurred_at: string; actor_name: string | null; payload: Record<string, unknown> };
type Interaction = { id: string; channel: string; outcome: string; occurred_at: string; created_at: string; summary: string; needed_info: string | null; next_step: string | null };
type History = { items: Event[]; interactions: Interaction[]; has_detailed_history: boolean; notice: string | null; next_cursor: string | null };
function localMinute() {
  const now = new Date();
  return new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}
const labels: Record<string, string> = { followup_callback:'Khách cần được liên hệ lại',followup_due:'Lịch nhắc chăm sóc',followup_updated:'Cập nhật chăm sóc', followup_review:'Đã gửi minh chứng chờ duyệt', customer_match_required:'Cần đối chiếu hồ sơ khách', customer_link_confirmed:'Đã xác nhận hồ sơ khách liên kết', created: 'Tiếp nhận yêu cầu', assignee_changed: 'Đổi người phụ trách', status_changed: 'Đổi trạng thái', internal_note_added: 'Thêm ghi chú nội bộ', interaction_recorded: 'Ghi nhận tương tác', archived: 'Lưu trữ yêu cầu', restored: 'Khôi phục yêu cầu', phone: 'Điện thoại', email: 'Email đã thực hiện', in_person: 'Gặp trực tiếp', other: 'Khác', connected: 'Đã trao đổi', no_response: 'Chưa liên hệ được', waiting_customer: 'Chờ khách phản hồi', resolved: 'Đã giải đáp', new: 'Mới', in_progress: 'Đang xử lý', done: 'Đã xử lý', spam: 'Spam', invalid: 'Không hợp lệ' };

export function RequestTimeline({ source, id, version, canReadInteractions, canCreateInteraction, archived, writeGate,onRecorded }: { source: 'contact' | 'quote'; id: string; version: unknown; canReadInteractions: boolean; canCreateInteraction: boolean; archived: boolean; writeGate:RequestWriteGate;onRecorded: () => Promise<void> }) {
  const [history, setHistory] = useState<History | null>(null);
  const [error, setError] = useState(''); const [loading, setLoading] = useState(true);
  const [channel, setChannel] = useState('phone'); const [outcome, setOutcome] = useState('connected');
  const [occurred, setOccurred] = useState(''); const [summary, setSummary] = useState('');
  const [needed, setNeeded] = useState(''); const [next, setNext] = useState('');
  const [confirmed, setConfirmed] = useState(false); const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState(''); const [notice, setNotice] = useState('');
  const request = useRef<{ content: string; key: string } | null>(null);
  const epoch = useRef(0);
  const fieldId = useId();
  const path = `/song-thanh/request-work/${source}/${id}`;
  const load = useCallback(async (before?: string) => {
    const current = ++epoch.current; setLoading(true); setError('');
    if (!before) setHistory(null);
    try {
      const result = await apiClient.get<History>(`${path}/timeline${before ? `?before=${encodeURIComponent(before)}` : ''}`);
      if (current !== epoch.current) return;
      setHistory(previous => before && previous ? { ...result, items: [...previous.items, ...result.items], interactions: [...previous.interactions, ...result.interactions] } : result);
    } catch (e) { if (current === epoch.current) { setHistory(null); setError(formatAdminError(e, 'contact-quote-load').message); } }
    finally { if (current === epoch.current) setLoading(false); }
  }, [path]);
  useEffect(() => { void load(); return () => { epoch.current++; }; }, [load, version, canReadInteractions]);
  async function save(event: FormEvent) {
    event.preventDefault(); if (saving || !confirmed||writeGate.busy||!writeGate.begin()) return;
    setSaveError(''); setNotice(''); setSaving(true);
    try {
      const content = { channel, outcome, occurred_at: new Date(occurred).toISOString(), confirmed, summary: summary.trim(), needed_info: needed.trim(), next_step: next.trim() };
      const fingerprint = JSON.stringify([path, content]);
      if (request.current?.content !== fingerprint) request.current = { content: fingerprint, key: crypto.randomUUID() };
      await apiClient.post(`${path}/interactions`, { ...content, request_key: request.current.key });
      setSummary(''); setNeeded(''); setNext(''); setOccurred(localMinute()); setConfirmed(false); request.current = null;
      setNotice('Đã lưu tương tác do bạn xác nhận. Trạng thái yêu cầu vẫn được quản lý riêng.');
      await load(); await onRecorded();
    } catch (e) { setSaveError(formatAdminError(e, 'contact-quote-action').message); }
    finally {writeGate.end();setSaving(false); }
  }
  return <section className="min-w-0 overflow-hidden rounded-sm border border-border bg-panel" aria-labelledby={`request-timeline-${id}`}>
    <div className="border-b border-border px-4 py-3"><h2 id={`request-timeline-${id}`} className="text-sm font-semibold text-text">Lịch sử xử lý và tương tác</h2></div>
    <div className="space-y-4 p-4">
      {loading && <p role="status" className="text-sm text-muted-foreground">Đang tải lịch sử…</p>}
      {error && <div role="alert" className="text-sm text-red-800"><p>{error}</p><Button type="button" variant="secondary" onClick={() => void load()}>Tải lại lịch sử</Button></div>}
      {history?.notice && <p className="text-sm text-muted-foreground">{history.notice}</p>}
      {history && history.items.length > 0 && <ol aria-label="Diễn biến yêu cầu" className="divide-y divide-border">
        {history.items.map(item => {
          const interaction = canReadInteractions ? history.interactions.find(row => row.id === item.payload.interaction_id) : null;
          return <li key={item.id} className="space-y-1 py-3 text-sm">
            <p className="font-medium text-text">{labels[item.type] || 'Cập nhật yêu cầu'}</p>
            <p className="text-xs text-muted-foreground">{formatDate(item.occurred_at)} · {item.actor_name || (item.type === 'followup_due' ? 'Hệ thống' : 'Khách hàng')}</p>
            {item.type === 'status_changed' && <p>{labels[String(item.payload.previous_status)] || String(item.payload.previous_status)} → {labels[String(item.payload.next_status)] || String(item.payload.next_status)}</p>}
            {interaction && <div className="space-y-1 border-l-2 border-primary pl-3">
              <p>{labels[interaction.channel]} · {labels[interaction.outcome]}</p><p className="text-xs text-muted-foreground">Thực hiện: {formatDate(interaction.occurred_at)} · Ghi nhận: {formatDate(interaction.created_at)}</p>
              <p className="whitespace-pre-wrap break-words">{interaction.summary}</p>
              {interaction.needed_info && <p className="whitespace-pre-wrap break-words"><strong>Cần bổ sung:</strong> {interaction.needed_info}</p>}
              {interaction.next_step && <p className="whitespace-pre-wrap break-words"><strong>Bước tiếp theo:</strong> {interaction.next_step}</p>}
            </div>}
          </li>;
        })}
      </ol>}
      {history?.next_cursor && <Button type="button" variant="secondary" disabled={loading} onClick={() => void load(history.next_cursor!)}>Xem lịch sử trước đó</Button>}
      {canCreateInteraction && !archived && <CollapsibleSection compact className="border-t border-border pt-2" title="Ghi nhận tương tác đã thực hiện" onExpand={() => {
        if (!occurred) setOccurred(localMinute());
      }}>
        <form className="space-y-3" onSubmit={save}>
          <fieldset disabled={saving||writeGate.busy} className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-[1fr_1fr_1.4fr]">
              <div className="space-y-1 text-sm"><label htmlFor={`${fieldId}-channel`}>Kênh tương tác</label><select id={`${fieldId}-channel`} className="min-h-11 w-full rounded-sm border border-border bg-panel px-3" value={channel} onChange={e => setChannel(e.target.value)}>{['phone','email','in_person','other'].map(key => <option key={key} value={key}>{labels[key]}</option>)}</select></div>
              <div className="space-y-1 text-sm"><label htmlFor={`${fieldId}-outcome`}>Kết quả tương tác</label><select id={`${fieldId}-outcome`} className="min-h-11 w-full rounded-sm border border-border bg-panel px-3" value={outcome} onChange={e => setOutcome(e.target.value)}>{['connected','no_response','waiting_customer','resolved','other'].map(key => <option key={key} value={key}>{labels[key]}</option>)}</select></div>
              <label className="flex min-w-0 flex-col gap-1 text-sm sm:col-span-2 xl:col-span-1">Thời điểm thực hiện<Input aria-label="Thời điểm thực hiện (giờ địa phương của thiết bị)" className="min-h-11 w-full min-w-0" type="datetime-local" required value={occurred} onChange={e => setOccurred(e.target.value)} /></label>
            </div>
            <label className="block space-y-1 text-sm">Tóm tắt trao đổi<Textarea className="min-h-16" rows={2} required maxLength={10000} value={summary} onChange={e => setSummary(e.target.value)} /></label>
            <div className="grid gap-3 sm:grid-cols-2">
            <label className="block space-y-1 text-sm">Thông tin cần bổ sung<Textarea rows={1} className="min-h-11" placeholder="Không bắt buộc" maxLength={2000} value={needed} onChange={e => setNeeded(e.target.value)} /></label>
            <label className="block space-y-1 text-sm">Bước tiếp theo<Textarea rows={1} className="min-h-11" placeholder="Không bắt buộc" maxLength={2000} value={next} onChange={e => setNext(e.target.value)} /></label>
            </div>
            <label className="flex items-start gap-3 text-sm"><input className="mt-1 h-5 w-5 shrink-0" type="checkbox" required checked={confirmed} onChange={e => setConfirmed(e.target.checked)} /><span>Tôi xác nhận tương tác này đã thực sự diễn ra và thông tin trên là đúng.</span></label>
          </fieldset>
          {saveError && <p role="alert" className="text-sm text-red-800">{saveError}</p>}
          <Button type="submit" disabled={saving || writeGate.busy||!confirmed}>{saving ? 'Đang lưu…' : 'Lưu tương tác'}</Button>
        </form>
      </CollapsibleSection>}
      {notice && <p role="status" className="text-sm text-emerald-800">{notice}</p>}
    </div>
  </section>;
}

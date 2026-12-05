'use client';
import { useEffect, useState } from 'react';
import { apiClient, ApiClientError } from '@/lib/api-client';
import { endpoints } from '@/lib/api-endpoints';
import { MEDIA_BATCH_UPDATED_EVENT } from './mediaAssistantTypes';
export const MEDIA_AI_JOB_CREATED_EVENT = 'song-thanh-media-ai-job-created';
type Job = { id: string; item_id: string; status: string; attempt: number; error_code: string | null };
const labels: Record<string, string> = { queued: 'Đang chờ', running: 'Đang phân tích', completed: 'Hoàn tất', failed: 'Lỗi', cancelled: 'Đã dừng' };
const root = endpoints.songThanh.mediaBatches;
export function MediaAnalysisQueue({ batchId }: { batchId: string }) {
  const [jobs, setJobs] = useState<Job[]>([]);
  const [error, setError] = useState('');
  const [history, setHistory] = useState<{ id: string; provenance: string; analysis: { description?: string; uncertainty?: string } }[]>([]);
  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    let signature = '';
    async function load() {
      clearTimeout(timer);
      try {
        const response = await apiClient.get<{ items: Job[] }>(`${root}/${batchId}/analysis-jobs`);
        if (!active) return;
        setJobs(response.items);
        const next = JSON.stringify(response.items);
        if (signature && next !== signature) window.dispatchEvent(new CustomEvent(MEDIA_BATCH_UPDATED_EVENT, { detail: batchId }));
        signature = next;
        timer = setTimeout(() => void load(), response.items.some((job) => ['queued', 'running'].includes(job.status)) ? 1000 : 10_000);
      } catch (cause) { if (active) setError(cause instanceof ApiClientError ? cause.serverMessage : 'Chưa đọc được hàng chờ phân tích.'); }
    }
    const refresh = () => { void load(); };
    void load();
    window.addEventListener(MEDIA_AI_JOB_CREATED_EVENT, refresh);
    return () => { active = false; clearTimeout(timer); window.removeEventListener(MEDIA_AI_JOB_CREATED_EVENT, refresh); };
  }, [batchId]);
  async function action(job: Job, type: 'cancel' | 'retry') {
    try { await apiClient.post(`${root}/analysis-jobs/${job.id}/${type}`); window.dispatchEvent(new Event(MEDIA_AI_JOB_CREATED_EVENT)); }
    catch (cause) { setError(cause instanceof ApiClientError ? cause.serverMessage : 'Chưa thể xử lý công việc.'); }
  }
  return <section className="my-4 rounded-lg border border-border bg-panel p-4" aria-label="Hàng chờ phân tích AI">
    <h3 className="font-semibold text-text">Phân tích nội dung theo yêu cầu</h3>
    <p className="mt-1 text-xs text-muted-foreground">Chỉ chạy những file bạn đã yêu cầu. Có thể đóng trang và quay lại xem tiến trình.</p>
    {error && <p role="alert" className="mt-2 text-sm text-danger">{error}</p>}
    {!jobs.length && <p className="mt-2 text-sm text-muted-foreground">Chưa có yêu cầu phân tích AI.</p>}
    <ul className="mt-2 space-y-2">{jobs.map((job) => <li key={job.id} className="flex flex-wrap items-center gap-3 border-t border-border pt-2 text-sm">
      <span className="break-all">{job.item_id.slice(0, 8)} · {labels[job.status]} · lần {job.attempt}{job.error_code ? ` · ${job.error_code}` : ''}</span>
      {['queued', 'running'].includes(job.status) && <button type="button" onClick={() => void action(job, 'cancel')} className="min-h-11 rounded border border-border px-3">Dừng phân tích</button>}
      {job.status === 'failed' && job.attempt < 3 && <button type="button" onClick={() => void action(job, 'retry')} className="min-h-11 rounded border border-border px-3">Thử lại file</button>}
      {job.status === 'completed' && <button type="button" onClick={() => void apiClient.get<{ items: typeof history }>(`${root}/${batchId}/items/${job.item_id}/analysis-history`).then((data) => setHistory(data.items)).catch(() => setError('Không đọc được lịch sử.'))} className="min-h-11 rounded border border-border px-3">Xem lịch sử phân tích</button>}
    </li>)}</ul>
    {history.length > 0 && <details open className="mt-3"><summary className="cursor-pointer text-sm font-semibold">Các phiên bản phân tích</summary><ul className="space-y-2 pt-2">{history.map((revision) => <li key={revision.id} className="text-sm"><strong>{revision.provenance}</strong><p>{revision.analysis.description}</p><p className="text-xs text-muted-foreground">{revision.analysis.uncertainty}</p></li>)}</ul></details>}
  </section>;
}

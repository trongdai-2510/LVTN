'use client';

import { useEffect, useState } from 'react';
import { apiClient, ApiClientError } from '@/lib/api-client';
import { endpoints } from '@/lib/api-endpoints';
import { MEDIA_BATCH_UPDATED_EVENT, type MediaItem } from './mediaAssistantTypes';

export const MEDIA_AI_JOB_CREATED_EVENT = 'song-thanh-media-ai-job-created';
export type MediaAnalysisJob = { id: string; item_id: string; status: string; attempt: number; error_code: string | null };
const labels: Record<string, string> = { queued: 'Đang chờ AI', running: 'AI đang đọc…', completed: 'Đã đọc', failed: 'Chưa đọc được', cancelled: 'Đã dừng' };
const root = endpoints.songThanh.mediaBatches;

export function MediaAnalysisQueue({ batchId, items, onJobsChange }: { batchId: string; items: MediaItem[]; onJobsChange: (jobs: MediaAnalysisJob[]) => void }) {
  const [jobs, setJobs] = useState<MediaAnalysisJob[]>([]);
  const [error, setError] = useState('');
  const [pending, setPending] = useState('');
  const [history, setHistory] = useState<{ id: string; analysis: { description?: string; uncertainty?: string } }[]>([]);
  useEffect(() => {
    let active = true, loading = false, refreshPending = false;
    let timer: ReturnType<typeof setTimeout>;
    let signature = '';
    async function load() {
      if (loading) { refreshPending = true; return; }
      clearTimeout(timer);
      loading = true;
      let delay = 5000;
      try {
        const response = await apiClient.get<{ items: MediaAnalysisJob[] }>(`${root}/${batchId}/analysis-jobs`);
        if (!active) return;
        // The endpoint returns newest first; older attempts belong in file history.
        const latest = response.items.filter((job, index, all) => all.findIndex(entry => entry.item_id === job.item_id) === index);
        setJobs(latest); onJobsChange(latest); setError('');
        const next = JSON.stringify(latest);
        if (signature && next !== signature) window.dispatchEvent(new CustomEvent(MEDIA_BATCH_UPDATED_EVENT, { detail: batchId }));
        signature = next;
        delay = latest.some(job => ['queued', 'running'].includes(job.status)) ? 1000 : 10_000;
      } catch (cause) {
        if (active) setError(cause instanceof ApiClientError ? cause.serverMessage : 'Chưa đọc được tiến trình AI.');
      } finally {
        loading = false;
        if (active) { timer = setTimeout(() => void load(), refreshPending ? 0 : delay); refreshPending = false; }
      }
    }
    const refresh = () => { void load(); };
    void load();
    window.addEventListener(MEDIA_AI_JOB_CREATED_EVENT, refresh);
    return () => { active = false; clearTimeout(timer); window.removeEventListener(MEDIA_AI_JOB_CREATED_EVENT, refresh); };
  }, [batchId, onJobsChange]);

  async function action(job: MediaAnalysisJob, type: 'cancel' | 'retry') {
    setPending(job.id);
    try { await apiClient.post(`${root}/analysis-jobs/${job.id}/${type}`); window.dispatchEvent(new Event(MEDIA_AI_JOB_CREATED_EVENT)); }
    catch (cause) { setError(cause instanceof ApiClientError ? cause.serverMessage : 'Chưa thể xử lý tệp.'); }
    finally { setPending(''); }
  }
  const visible = jobs.filter(job => ['queued', 'running', 'failed'].includes(job.status));
  const completed = jobs.filter(job => job.status === 'completed').length;
  const activeCount = jobs.filter(job => ['queued', 'running'].includes(job.status)).length;
  const failedCount = jobs.filter(job => job.status === 'failed').length;
  if (!jobs.length && !error) return null;
  return <section aria-label="Tiến trình đọc tệp" className="border-y border-border py-3 text-sm">
    {error && <div role="alert" className="flex flex-wrap items-center gap-3 text-danger"><span>{error}</span><button type="button" onClick={() => window.dispatchEvent(new Event(MEDIA_AI_JOB_CREATED_EVENT))} className="min-h-11 text-primary underline">Đọc lại tiến trình</button></div>}
    {completed > 0 && <p className="text-xs text-muted-foreground">AI đã đọc {completed} tệp</p>}
    {activeCount > 0 && <p role="status" className="font-medium text-primary">AI đang đọc {activeCount} tệp</p>}
    {failedCount > 0 && <p className="text-xs text-danger">{failedCount} tệp cần thử lại</p>}
    {visible.length > 0 && <details><summary className="min-h-11 cursor-pointer py-3 text-xs text-primary">Theo dõi từng tệp ({visible.length})</summary><ul className="max-h-52 divide-y divide-border overflow-y-auto">{visible.map(job => <li key={job.id} className="flex flex-wrap items-center gap-3 py-2">
      <span className="min-w-0 flex-1 break-words"><strong className="font-medium">{items.find(item => item.id === job.item_id)?.original_filename ?? 'Tệp trong lượt'}</strong><span className="ml-2 text-muted-foreground">{labels[job.status]}</span></span>
      {['queued', 'running'].includes(job.status) && <button type="button" disabled={pending === job.id} onClick={() => void action(job, 'cancel')} className="min-h-11 rounded-lg border border-border px-3 disabled:opacity-50">Dừng đọc</button>}
      {job.status === 'failed' && job.attempt < 3 && <button type="button" disabled={pending === job.id} onClick={() => void action(job, 'retry')} className="min-h-11 rounded-lg border border-border px-3 disabled:opacity-50">Thử đọc lại</button>}
    </li>)}</ul></details>}
    {jobs.some(job => ['completed', 'cancelled'].includes(job.status)) && <details className="mt-2">
      <summary className="min-h-11 cursor-pointer py-3 text-xs font-semibold text-primary">Lịch sử đọc tệp</summary>
      <ul>{jobs.filter(job => ['completed', 'cancelled'].includes(job.status)).map(job => <li key={job.id} className="flex flex-wrap items-center justify-between gap-2 border-t border-border py-2">
        <span className="min-w-0 break-words">{items.find(item => item.id === job.item_id)?.original_filename ?? 'Tệp trong lượt'} · {labels[job.status]}</span>
        {job.status === 'completed' && <button type="button" onClick={() => void apiClient.get<{ items: typeof history }>(`${root}/${batchId}/items/${job.item_id}/analysis-history`).then(data => setHistory(data.items)).catch(() => setError('Không đọc được lịch sử tệp.'))} className="min-h-11 text-primary underline">Xem kết quả cũ</button>}
      </li>)}</ul>
      {history.length > 0 && <ol className="space-y-2">{history.map((revision, index) => <li key={revision.id}><strong className="text-xs">Kết quả {index + 1}</strong><p>{revision.analysis.description}</p><p className="text-xs text-muted-foreground">{revision.analysis.uncertainty}</p></li>)}</ol>}
    </details>}
  </section>;
}

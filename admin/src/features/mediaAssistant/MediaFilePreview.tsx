'use client';

import { useEffect, useState } from 'react';
import { Modal } from '@/components/ui/Modal';
import { AdminFileThumbnail } from '@/features/website-content/AdminFileThumbnail';
import { apiClient } from '@/lib/api-client';
import { endpoints } from '@/lib/api-endpoints';
import type { MediaItem } from './mediaAssistantTypes';

export function MediaFilePreview({ item }: { item: MediaItem }) {
  const [open, setOpen] = useState(false);
  const [pdfUrl, setPdfUrl] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const image = item.mime_type.startsWith('image/');
  const file = { id: item.file_id, original_filename: item.original_filename, mime_type: item.mime_type };
  useEffect(() => {
    if (!open || image) return;
    let active = true, url = '';
    setLoading(true); setError(''); setPdfUrl('');
    void apiClient.getBlob(`${endpoints.songThanh.files}/${item.file_id}/download`).then(blob => {
      if (blob.type.split(';')[0] !== 'application/pdf') throw new Error('Invalid PDF response');
      if (active) { url = URL.createObjectURL(blob); setPdfUrl(url); }
    }).catch(() => { if (active) setError('Chưa mở được PDF. Bạn có thể thử lại hoặc tải tệp gốc.'); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; if (url) URL.revokeObjectURL(url); };
  }, [open, image, item.file_id]);
  async function download() {
    setLoading(true); setError('');
    try {
      const blob = await apiClient.getBlob(`${endpoints.songThanh.files}/${item.file_id}/download`);
      const url = URL.createObjectURL(blob), anchor = document.createElement('a');
      anchor.href = url; anchor.download = item.original_filename;
      document.body.appendChild(anchor); anchor.click(); anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch { setError('Chưa tải được tệp gốc. Hãy thử lại.'); }
    finally { setLoading(false); }
  }
  return <div className="min-w-0 space-y-2">
    <button type="button" onClick={() => setOpen(true)} aria-label={image ? 'Phóng to ảnh' : 'Xem PDF'} className="group relative block w-full overflow-hidden rounded-lg bg-[#f4f7f9] focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary">
      {image ? <AdminFileThumbnail file={file} alt={item.original_filename} className="h-52 w-full border-0 bg-transparent sm:h-60 [&_img]:object-contain" /> : <span className="flex min-h-36 items-center justify-center text-sm font-semibold text-primary">Xem PDF</span>}
      {image && <span className="absolute bottom-2 right-2 rounded-md border border-border bg-panel px-2 py-1 text-xs text-primary">Phóng to</span>}
    </button>
    <button type="button" disabled={loading} onClick={() => void download()} className="min-h-11 text-xs font-medium text-primary underline disabled:opacity-50">Tải tệp gốc</button>
    {!open && error && <p role="alert" className="text-sm text-danger">{error}</p>}
    <Modal open={open} title={item.original_filename} onClose={() => setOpen(false)} panelClassName="max-w-5xl" bodyClassName="p-3">
      {image ? <AdminFileThumbnail file={file} alt={`Ảnh phóng to: ${item.original_filename}`} className="h-[65dvh] w-full border-0 bg-transparent [&_img]:object-contain" /> : loading ? <p role="status" className="p-5 text-sm">Đang mở PDF…</p> : pdfUrl && <iframe title={`Xem PDF: ${item.original_filename}`} src={pdfUrl} className="h-[65dvh] w-full rounded-lg border border-border" />}
      {error && <p role="alert" className="p-3 text-sm text-danger">{error}</p>}
      <button type="button" disabled={loading} onClick={() => void download()} className="min-h-11 px-3 text-sm text-primary underline disabled:opacity-50">Tải tệp gốc</button>
    </Modal>
  </div>;
}

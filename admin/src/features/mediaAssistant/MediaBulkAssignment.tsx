'use client';

import { useState } from 'react';
import { MediaProductPicker } from './MediaProductPicker';
import { MediaTargetModel } from './MediaTargetModel';
import { MediaThumbnail } from './MediaThumbnail';
import { makeTask, taskIsCurrent, type MediaTask } from './mediaTask';
import type { MediaBatchDetail, MediaItem, ProductChoice } from './mediaAssistantTypes';
import type { MediaAnalysisJob } from './MediaAnalysisQueue';
import styles from './mediaSelection.module.css';

export function MediaBulkAssignment({ items, detail, jobs, busy, canPublish, recent, onProduct, onRemove, onAssign, onInspect, onStop, progress, error, results }: {
  items: MediaItem[]; detail: MediaBatchDetail; jobs: MediaAnalysisJob[]; busy: boolean; canPublish: boolean; recent: ProductChoice[];
  onProduct: (product: ProductChoice) => void; onRemove: (id: string) => void; onAssign: (tasks: MediaTask[]) => void; onInspect: (id: string) => void;
  onStop: () => void; progress: string; error: string; results: Record<string, string>;
}) {
  const [product, setProduct] = useState<ProductChoice | null>(null);
  const [changing, setChanging] = useState(false);
  const [model, setModel] = useState<{ id: string | null; label: string }>({ id: null, label: '' });
  const [documentType, setDocumentType] = useState('other');
  const remaining = items.filter(item => !['applied', 'skipped'].includes(detail.items.find(current => current.id === item.id)?.status ?? ''));
  const tasks = product ? remaining.map(item => {
    const task = makeTask(item, product.id, model.id, product.name, 'Bạn chọn chung sản phẩm cho các tệp đã đánh dấu');
    if (task.attachment.kind === 'document') task.attachment.document_type = documentType;
    return task;
  }) : [];
  const stale = tasks.some(task => !taskIsCurrent(task, detail));
  const reading = remaining.some(item => jobs.some(job => job.item_id === item.id && ['queued', 'running'].includes(job.status)));
  const observed = remaining.filter(item => item.local_analysis?.observed_codes.length);
  const done = items.length - remaining.length;
  const hasImages = remaining.some(item => item.mime_type.startsWith('image/'));
  const hasPdf = remaining.some(item => item.mime_type === 'application/pdf');

  function choose(next: ProductChoice) { setProduct(next); setChanging(false); setModel({ id: null, label: '' }); onProduct(next); }

  return <section className={styles.bulk} aria-label="Gán các tệp đã chọn">
    <header className={styles.bulkHeading}><span>Gán nhiều tệp</span><h2>{remaining.length ? `${remaining.length} tệp sẽ nhận cùng sản phẩm` : items.length ? 'Đã xử lý các tệp đã chọn' : 'Chọn những tệp cùng sản phẩm'}</h2><p>Đánh dấu những tệp cùng sản phẩm, chọn nơi nhận rồi kiểm tra trước khi lưu.</p></header>
    {remaining.length > 0 && <div className={styles.bulkDestination}>
      {(!product || changing) ? <MediaProductPicker label={`Chọn sản phẩm cho ${remaining.length} tệp đã chọn`} busy={busy} recent={recent} onChoose={choose} /> : <div className={styles.chosenProduct}><span>Sản phẩm nhận {remaining.length} tệp</span><strong>{product.name}{model.label ? ` · ${model.label}` : ''}</strong><button type="button" disabled={busy} onClick={() => setChanging(true)}>Đổi sản phẩm</button><MediaTargetModel groupId={product.id} variantId={model.id} busy={busy} onChange={(id, label) => setModel({ id, label })} /></div>}
      {product && changing && <button type="button" className={styles.textButton} disabled={busy} onClick={() => setChanging(false)}>Giữ sản phẩm đã chọn</button>}
      {hasPdf && <label className={styles.documentType}>Loại tài liệu PDF<select value={documentType} disabled={busy} onChange={event => setDocumentType(event.target.value)}><option value="other">Khác</option><option value="datasheet">Datasheet</option><option value="manual">Hướng dẫn</option><option value="catalogue">Catalogue</option><option value="certificate">Chứng nhận</option></select></label>}
      {observed.length > 0 && <p className={styles.warning}>Có {observed.length} tệp đã đọc được mã: {[...new Set(observed.flatMap(item => item.local_analysis?.observed_codes ?? []))].join(', ')}. Kiểm tra các mã này thuộc sản phẩm đã chọn.</p>}
      {reading && <p role="status" className={styles.warning}>Có tệp đang được AI đọc. Chờ đọc xong rồi kiểm tra lại trước khi gán.</p>}
      {stale && !busy && <p role="alert" className={styles.warning}>Trạng thái hoặc gợi ý của tệp đã thay đổi. Bỏ chọn rồi chọn lại các tệp để kiểm tra thông tin mới trước khi lưu.</p>}
    </div>}
    {items.length > 0 && <><h3 className={styles.selectedTitle}>Kiểm tra {items.length} tệp đã chọn</h3><ul className={styles.selectedGrid}>{items.map(item => <li key={item.id}>
      <button type="button" className={styles.selectedPreview} disabled={busy} aria-label={`Kiểm tra ${item.original_filename}`} onClick={() => onInspect(item.id)}><MediaThumbnail file={{ id: item.file_id, original_filename: item.original_filename, mime_type: item.mime_type }} className="h-20 w-full" /><strong title={item.source_path}>{item.original_filename}</strong></button>
      {results[item.id] && <small role="status">{results[item.id]}</small>}
      <button type="button" className={styles.removeFile} disabled={busy} onClick={() => onRemove(item.id)} aria-label={`Bỏ chọn ${item.original_filename}`}>Bỏ chọn</button>
    </li>)}</ul></>}
    <footer className={styles.bulkActions} data-page-actions>
      <div><strong>{remaining.length ? `Đang chọn ${remaining.length} tệp` : done ? `Đã xử lý ${done} tệp` : 'Chưa chọn tệp nào'}</strong><p>{[hasImages ? canPublish ? 'Ảnh được lưu và công bố lên website.' : 'Ảnh được lưu và gửi duyệt.' : '', hasPdf ? 'PDF được lưu riêng tư.' : ''].filter(Boolean).join(' ')}</p>{progress && <p role="status">{progress}</p>}{error && <p role="alert" className={styles.warning}>{error}</p>}</div>
      {busy && progress ? <button type="button" className={styles.secondary} onClick={onStop}>Dừng sau tệp hiện tại</button> : <button type="button" className={styles.primary} disabled={busy || !tasks.length || stale || reading || changing} onClick={() => onAssign(tasks)}>{canPublish && hasImages ? `Lưu ${remaining.length} tệp và công bố ảnh` : `Lưu ${remaining.length} tệp vào sản phẩm`}</button>}
    </footer>
  </section>;
}

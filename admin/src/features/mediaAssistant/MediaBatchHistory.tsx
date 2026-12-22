'use client';

import { useState } from 'react';
import { ArrowRight, FileImage, Search } from '@/components/icons';
import type { MediaBatch } from './mediaAssistantTypes';
import { mediaBatchLabel } from './mediaBatchLabel';
import styles from './mediaIntake.module.css';

export function MediaBatchHistory({ batches, activeId, busy, loading, unavailable, canUpload, canAssign, onOpen }: {
  canUpload: boolean; canAssign: boolean;
  batches: MediaBatch[]; activeId?: string; busy: boolean; loading: boolean; unavailable: boolean; onOpen: (id: string) => void;
}) {
  const [query, setQuery] = useState('');
  const [scope, setScope] = useState('all');
  const visible = batches.filter(batch =>
    (scope === 'all' || (scope === 'done' ? batch.status === 'applied' : batch.status !== 'applied')) &&
    mediaBatchLabel(batch).toLocaleLowerCase('vi').includes(query.trim().toLocaleLowerCase('vi'))
  );

  return <section className={styles.history} aria-labelledby="media-history-title" aria-busy={loading}>
    <header className={styles.historyHeader}>
      <div><h2 id="media-history-title">Lượt đã lưu <span>{batches.length}</span></h2></div>
      {batches.length > 0 && <div className={styles.historyTools}>
        <label className={styles.search}><Search size={17} aria-hidden="true" /><input type="search" aria-label="Tìm lượt đã lưu" placeholder="Tìm tên lượt…" value={query} onChange={event => setQuery(event.target.value)} /></label>
        <select aria-label="Trạng thái lượt đã lưu" value={scope} onChange={event => setScope(event.target.value)}><option value="all">Tất cả trạng thái</option><option value="pending">Chưa xử lý xong</option><option value="done">Đã xử lý</option></select>
      </div>}
    </header>
    {loading && !batches.length ? <p className={styles.historyEmpty} role="status">Đang tải các lượt đã lưu…</p> : unavailable && !batches.length ? <p className={styles.historyEmpty}>Chưa đọc được các lượt đã lưu. Dùng nút tải lại danh sách lượt ở trên để thử lại.</p> : !batches.length ? <div className={styles.historyEmpty}><FileImage size={24} aria-hidden="true" /><strong>Chưa có lượt đã lưu</strong>{canUpload && <p>Chọn ảnh hoặc PDF để bắt đầu.</p>}</div> : <>
      <div className={styles.historyColumns} aria-hidden="true"><span>Tên lượt / Ngày tạo</span><span>Số tệp</span><span>Trạng thái</span><span /></div>
      <ul className={styles.historyList}>{visible.map(batch => {
        const date = new Date(batch.created_at);
        const current = activeId === batch.id;
        const done = batch.status === 'applied';
        return <li key={batch.id}><button type="button" disabled={busy} aria-current={current ? 'true' : undefined} onClick={() => onOpen(batch.id)}>
          <span className={styles.historyName}><FileImage size={21} aria-hidden="true" /><span><strong>{mediaBatchLabel(batch)}</strong><small>{Number.isNaN(date.getTime()) ? 'Chưa có ngày tạo' : new Intl.DateTimeFormat('vi-VN', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Asia/Ho_Chi_Minh' }).format(date)}</small></span></span>
          <span className={styles.fileCount}>{batch.item_count ?? 0} tệp</span>
          <span className={styles.batchStatus} data-done={done}>{done ? 'Đã xử lý' : 'Chưa xử lý xong'}</span>
          <span className={styles.openBatch}>{current ? 'Đang mở' : done ? 'Xem kết quả' : canAssign ? 'Tiếp tục' : 'Xem tệp'}<ArrowRight size={16} aria-hidden="true" /></span>
        </button></li>;
      })}</ul>
      {!visible.length && <p className={styles.historyEmpty}>Không có lượt khớp với tên và trạng thái đã chọn.</p>}
      {batches.length >= 50 && <p className={styles.historyFootnote}>Hiển thị tối đa 50 lượt gần nhất.</p>}
    </>}
  </section>;
}

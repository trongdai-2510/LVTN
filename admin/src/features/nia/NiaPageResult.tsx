import { useEffect } from 'react';
import { NIA_OPEN_PAGE, NIA_PAGE_SAVED } from './niaPresentation';
import Link from 'next/link';
import type { NiaProposal } from './nia.types';
import styles from './nia.module.css';

export function NiaPageResult({ proposal }: { proposal: NiaProposal }) {
  const result = proposal.result!;
  const { page_content_id, updated_at, state, review_status, no_changes_needed } = result;
  useEffect(() => {
    if (!page_content_id || !updated_at) return;
    window.dispatchEvent(new CustomEvent(NIA_PAGE_SAVED, {
      detail: { page_content_id, updated_at, state, review_status, no_changes_needed }
    }));
  }, [page_content_id, updated_at, state, review_status, no_changes_needed]);

  const published = result.state === 'published';
  const rejected = result.review_status === 'rejected' || result.state === 'rejected';
  const pending = result.state === 'pending_review' && !rejected;
  let title = 'Đã lưu bản nháp';
  let description = 'Trang chưa xuất bản trên website.';
  if (result.no_changes_needed) {
    title = 'Nội dung đã đúng yêu cầu';
    description = 'Nội dung và trạng thái hiển thị được giữ nguyên.';
  } else if (rejected) {
    title = 'Thay đổi chưa được duyệt';
    description = 'Mở trang để xem lý do và chỉnh lại. Nội dung hiện tại được giữ nguyên.';
  } else if (pending) {
    title = 'Đã gửi Super Admin duyệt';
    description = 'Nội dung hiện tại được giữ nguyên trong lúc chờ duyệt.';
  } else if (published) {
    title = 'Trang đang hiển thị trên website';
    description = 'Thay đổi đã được lưu và xuất bản.';
  }
  const pageTitle = result.title ?? (typeof proposal.preview.after === 'string' ? proposal.preview.after.split('\n')[0] : 'Trang nội dung');
  const website = process.env.NEXT_PUBLIC_PUBLIC_SITE_URL?.replace(/\/$/, '') || 'http://localhost:3000';
  return <article className={styles.proposal} aria-label="Kết quả trang nội dung">
    <h2 className={styles.pageResultTitle}>{title}</h2>
    <p className={styles.proposalTarget}>{pageTitle}</p>
    <p className={styles.meta}>{description}</p>
    <div className={styles.pageResultActions}>
      <Link href={`/page-contents/${result.page_content_id}`} onNavigate={() => window.dispatchEvent(new Event(NIA_OPEN_PAGE))}>Mở trang để kiểm tra</Link>
      {published && result.public_path && <a href={`${website}${result.public_path}`} target="_blank" rel="noopener noreferrer">Xem trên website</a>}
    </div>
  </article>;
}

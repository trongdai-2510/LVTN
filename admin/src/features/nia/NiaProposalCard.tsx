'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { apiClient } from '@/lib/api-client';
import type { NiaProposal } from './nia.types';
import { displayValue, fieldLabel, recordLabel, resources, type NiaResource } from './niaPresentation';
import styles from './nia.module.css';
import { useAuthState } from '@/features/auth/useAuthState';
import { canPublishProductRevisions, publishProductRevision } from '@/features/product-domain/productRevisionActions';
import {NiaImportDiff} from './NiaImportDiff';
import { niaErrorText } from './niaErrors';

export function NiaProposalCard({ proposal, permissions, busy, perform, refresh, onNotice }: {
  proposal: NiaProposal; permissions: string[]; busy: boolean; perform: (action: () => Promise<void>) => Promise<boolean>;
  refresh: () => Promise<void>; onNotice: (message: string) => void;
}) {
  const auth = useAuthState();
  const resource = proposal.spec.resource;
  const readable = ['product', 'variant', 'contact', 'quote'].includes(resource);
  const canRead = permissions.includes(resource === 'product' ? 'product_group.read' : resource === 'variant' ? 'product_variant.read' : `${resource}.read`);
  const [target, setTarget] = useState('');
  const [people, setPeople] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(readable);
  const [error, setError] = useState(false);
  const [publishedTarget, setPublishedTarget] = useState(false);
  const [actionError,setActionError]=useState('');
  const canPublish = canPublishProductRevisions(auth.roles, permissions);
  const published=proposal.result?.state==='published'||proposal.result?.review_status==='published';
  const alreadyMatches=resource==='content'&&proposal.result?.no_changes_needed===true;
  const awaitingReview=proposal.result?.state==='pending_review'&&!published&&proposal.result.review_status!=='rejected';
  const publishOnConfirm = proposal.status === 'pending' && canPublish && (resource === 'product' || resource === 'variant') && publishedTarget;
  const resultProductId = proposal.result?.product_group_id || (resource === 'product' ? proposal.spec.target_id : '');
  useEffect(() => {
    if (!readable || !canRead) { setLoading(false); return; }
    let active = true;
    setLoading(true); setError(false);
    void apiClient.get<Record<string, unknown>>(`${resources[resource as NiaResource].endpoint}/${proposal.spec.target_id}`).then((data) => {
      if (!active) return;
      const record = ['contact', 'quote', 'product_group', 'product_variant'].map((key) => data[key]).find((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object' && !Array.isArray(item))) ?? data;
      setTarget(recordLabel(record));
      setPublishedTarget(record.review_status === 'approved' && record.publish_status === 'published');
      const options = Array.isArray(data.assignee_options) ? data.assignee_options : [];
      setPeople(Object.fromEntries(options.map((person) => [String(person.id), String(person.display_name ?? person.name ?? person.email ?? 'Nhân viên')])));
    }).catch(() => { if (active) setError(true); }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [resource, proposal.spec.target_id, readable, canRead]);
  const value = (item: unknown) => proposal.preview.field === 'assigned_to' ? item == null ? 'Chưa phân công' : people[String(item)] ?? 'Nhân viên không còn khả dụng' : displayValue(item, proposal.preview.field);

  const before=proposal.preview.before && typeof proposal.preview.before==='object'?proposal.preview.before as Record<string,unknown>:{};
  const mediaFile=before.file && typeof before.file==='object'?before.file as Record<string,unknown>:{};
  const mediaGroup=before.group && typeof before.group==='object'?before.group as Record<string,unknown>:{};
  const mediaVariant=before.variant && typeof before.variant==='object'?before.variant as Record<string,unknown>:{};
  const productHref=resultProductId?`/product-groups/${resultProductId}${proposal.result?.revision_id?`?revision=${proposal.result.revision_id}`:''}`:'';
  function run(action:()=>Promise<void>) {
    setActionError('');
    void perform(async()=>{try{await action();}catch(cause){setActionError(niaErrorText(cause));}});
  }
  async function confirm() {
    const outcome = await apiClient.post<{ result?: NonNullable<NiaProposal['result']> }>(`/song-thanh/nia/actions/${proposal.id}/confirm`);
    let published = false;
    try {
      const result = outcome.result;
      if (publishOnConfirm && result?.state === 'pending_review' && result.revision_id) {
        const productId = result.product_group_id || (resource === 'product' ? proposal.spec.target_id : proposal.preview.product_group_id);
        if (!productId) throw new Error('Bản sửa đã lưu. Mở sản phẩm để kiểm tra trước khi công bố.');
        await publishProductRevision(productId, result.revision_id);
        published = true;
      }
    } catch(cause) {
      setActionError(`Bản sửa đã lưu, nhưng chưa công bố. ${niaErrorText(cause)}`);
      return;
    } finally { await refresh(); }
    onNotice(published ? 'Đã lưu và công bố thay đổi.' : outcome.result?.state === 'pending_review' ? 'Đã gửi bản sửa chờ duyệt.' : 'Đã lưu thay đổi.');
  }

  return <article className={styles.proposal} aria-label="Đề xuất thay đổi">
    <div className={styles.proposalHeading}><h2>{alreadyMatches?'Kết quả kiểm tra':proposal.status==='pending'?'Xem trước thay đổi':'Kết quả thay đổi'}</h2><span className={styles.badge}>{alreadyMatches?'Nội dung đã đúng':published?(resource==='content'?'Đã xuất bản':'Đã công bố'):awaitingReview?'Chờ duyệt':resource==='content'&&proposal.result?.review_status==='rejected'?'Đã từ chối':proposal.status === 'completed' ? 'Đã lưu' : proposal.status === 'cancelled' ? 'Đã hủy' : 'Chờ xác nhận'}</span></div>
    <p className={styles.proposalTarget}>{target || proposal.preview.model_code || (loading ? 'Đang tải thông tin…' : resources[resource as NiaResource]?.label ?? 'Nội dung đã chọn')}</p>
    {resource!=='media'&&<p className={styles.proposalField}>{resource === 'variant' ? proposal.preview.field : fieldLabel(proposal.preview.field)}</p>}
    {resource==='media' && proposal.spec.operation==='link' ? <div className={styles.diff}><div><strong>Tệp cần gán</strong><p>{String(mediaFile.original_filename??'Tệp đã chọn')}</p></div><div><strong>Sản phẩm đích</strong><p>{String(mediaGroup.name??'Sản phẩm đã chọn')}{mediaVariant.model_code?` · ${mediaVariant.model_code}`:''}</p></div></div> : resource==='import' && proposal.spec.operation==='conflict' ? <div className={styles.diff}><div><strong>Dữ liệu hiện tại</strong><p>{displayValue(before.existing_data)}</p></div><div><strong>Quyết định</strong><p>{proposal.preview.after&&typeof proposal.preview.after==='object'&&'decision' in proposal.preview.after&&proposal.preview.after.decision==='skip'?'Bỏ qua dòng xung đột':'Giữ dữ liệu hiện tại'}</p></div></div> : resource==='import' && proposal.spec.operation==='apply' && proposal.preview.before && typeof proposal.preview.before==='object' && 'fields' in proposal.preview.before && Array.isArray(proposal.preview.before.fields)
      ? <NiaImportDiff fields={proposal.preview.before.fields} />
      : <div className={styles.diff}><div><strong>Hiện tại</strong><p>{value(proposal.preview.before)}</p></div><div><strong>Sau thay đổi</strong><p>{value(proposal.preview.after)}</p></div></div>}
    {proposal.status==='pending' && <p className={styles.warning}>{publishOnConfirm ? 'Xác nhận sẽ lưu và công bố thay đổi lên website.' : resource==='media'&&proposal.spec.operation==='link'?'Gán tệp vào sản phẩm đã chọn. Nếu sản phẩm đang công bố, thay đổi sẽ được lưu thành bản sửa để duyệt.':proposal.preview.warning}</p>}
    {(error || readable && !canRead) && <p role="alert" className={styles.error}>Chưa xác minh được nội dung đang sửa. Hãy mở lại bản ghi trước khi xác nhận.</p>}
    {proposal.status === 'pending' && <><p className={styles.meta}>Có thể xác nhận đến {new Date(proposal.expires_at).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' })}</p><div className={styles.actions}>
      <button type="button" className={styles.primary} disabled={busy || loading || error || readable && !canRead} onClick={() => run(confirm)}>{publishOnConfirm ? 'Xác nhận và công bố' : 'Xác nhận thay đổi'}</button>
      <button type="button" disabled={busy} onClick={() => run(async () => { await apiClient.post(`/song-thanh/nia/actions/${proposal.id}/cancel`); await refresh(); })}>Hủy đề xuất</button>
    </div></>}
    {resource!=='content'&&(proposal.result?.state === 'pending_review'||published) && <p className={styles.reviewResult}>{published ? 'Bản sửa đã được công bố.' : proposal.result?.review_status === 'rejected' ? 'Thay đổi này đã được bỏ. Mở sản phẩm để chỉnh và gửi lại.' : canPublish ? 'Bản sửa chưa công bố.' : 'Đã gửi bản sửa chờ Super Admin duyệt.'}{productHref&&permissions.includes('product_group.read') ? <Link href={productHref}>Xem bản sửa</Link> : resource === 'variant' && <Link href={`/product-variants/${proposal.spec.target_id}`}>Xem model</Link>}</p>}
    {resource==='content'&&permissions.includes('page_content.read')&&proposal.result?.page_content_id&&proposal.result.state!=='draft'&&<p className={styles.reviewResult}>{alreadyMatches?'Nội dung đã đúng yêu cầu. Trạng thái hiển thị được giữ nguyên.':published?'Trang đã xuất bản trên website.':proposal.result.review_status==='rejected'?'Thay đổi đã bị từ chối. Nội dung hiện tại được giữ nguyên.':'Đã gửi thay đổi chờ Super Admin duyệt. Nội dung hiện tại được giữ nguyên.'} <Link href={`/page-contents/${proposal.result.page_content_id}`}>Mở trang nội dung</Link>{published&&proposal.result.public_path&&<a href={`${process.env.NEXT_PUBLIC_PUBLIC_SITE_URL?.replace(/\/$/,'')||'http://localhost:3000'}${proposal.result.public_path}`} target="_blank" rel="noopener noreferrer">Xem trên website</a>}</p>}
    {proposal.result?.state==='draft'&&proposal.result.page_content_id&&permissions.includes('page_content.read')&&<p className={styles.reviewResult}>{alreadyMatches?'Nội dung đã đúng yêu cầu. Trang vẫn là bản nháp.':'Trang đã lưu bản nháp, chưa xuất bản.'} <Link href={`/page-contents/${proposal.result.page_content_id}`}>Mở bản nháp</Link></p>}
    {actionError&&<p role="alert" className={styles.error}>{actionError}</p>}
    {awaitingReview&&canPublish&&resultProductId&&proposal.result?.revision_id&&<div className={styles.actions}><button type="button" className={styles.primary} disabled={busy} onClick={()=>run(async()=>{try{await publishProductRevision(resultProductId,proposal.result!.revision_id!);onNotice('Đã công bố bản sửa.');}finally{await refresh();}})}>Công bố bản sửa</button></div>}
  </article>;
}

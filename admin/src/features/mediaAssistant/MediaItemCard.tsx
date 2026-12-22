'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';

import { MediaFilePreview } from './MediaFilePreview';
import { MediaTargetModel } from './MediaTargetModel';
import { MediaProductPicker } from './MediaProductPicker';
import {isDuplicateMedia} from './mediaAssistantTypes';
import type { MediaAttachment, MediaCandidate, MediaItem, ProductChoice } from './mediaAssistantTypes';
import styles from './mediaSelection.module.css';

const documentTypes = [
  ['datasheet', 'Datasheet'], ['manual', 'Hướng dẫn'], ['catalogue', 'Catalogue'],
  ['certificate', 'Chứng nhận'], ['other', 'Khác']
];
export type MediaItemDraft = {attachments:MediaAttachment[];targetNames:Record<string,string>};
const itemStatusLabels: Record<MediaItem['status'], string> = {
  pending: 'Chưa đối chiếu', suggested: 'Có gợi ý', unmatched: 'Chưa tìm thấy sản phẩm',
  confirmed: 'Đã xác nhận', applied: 'Đã gán', skipped: 'Đã bỏ qua', failed: 'Cần xem lại'
};

function labelFor(candidate: MediaCandidate) {
  return candidate.variantName && candidate.variantName !== candidate.groupName
    ? `${candidate.groupName} — ${candidate.variantName}` : candidate.groupName;
}

function evidenceFor(candidate: MediaCandidate) {
  return [...new Set(candidate.evidence.map((entry) => {
    const place = entry.source === 'filename' ? 'tên file' : entry.source === 'folder' ? 'tên thư mục' : 'nội dung file';
    return `Mã ${entry.value} từ ${place}`;
  }))].join(' · ');
}

function documentTypeHint(path: string): string {
  const name = path.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[đĐ]/g, 'd').toLowerCase();
  const hints = [
    ['datasheet', /data[ _-]?sheet|technical[ _-]?data|thong[ _-]?so/],
    ['manual', /manual|user[ _-]?guide|huong[ _-]?dan|lap[ _-]?dat/],
    ['catalogue', /catalog|brochure/],
    ['certificate', /certificate|chung[ _-]?nhan|test[ _-]?report/]
  ].filter(([, pattern]) => (pattern as RegExp).test(name));
  return hints.length === 1 ? hints[0][0] as string : 'other';
}

export function MediaItemCard({ item, embedded = false, readOnly=false, draft, onDraftChange, canConfirm, canPublish, canAnalyzeLocally, busy, onConfirm, onAnalyzeLocally, recentProducts = [], onProductChosen }: {
  item: MediaItem;
  embedded?: boolean;
  readOnly?:boolean;
  draft?:MediaItemDraft;
  onDraftChange?:(draft:MediaItemDraft)=>void;
  canConfirm: boolean;
  canPublish: boolean;
  canAnalyzeLocally: boolean;
  busy: boolean;
  onConfirm: (itemId: string, decision: { mode: 'skip' | 'attach'; attachments?: MediaAttachment[] }) => Promise<void>;
  onAnalyzeLocally: (itemId: string) => Promise<void>;
  recentProducts?: ProductChoice[];
  onProductChosen?: (product: ProductChoice) => void;
}) {
  const isImage = item.mime_type.startsWith('image/');
  const [attachments, setAttachments] = useState<MediaAttachment[]>(() => draft?.attachments ?? item.decision?.attachments ?? []);
  const [showSearch, setShowSearch] = useState(false);
  const [addingTarget, setAddingTarget] = useState(false);
  const [targetNames, setTargetNames] = useState<Record<string, string>>(draft?.targetNames??{});
  const manuallyChosen = useRef(Boolean(draft));
  const locked = item.status === 'applied' || readOnly || !canConfirm;
  const hasProductReview=Boolean(item.applied_result?.some(result=>result.revision_id));
  const needsProductReview=Boolean(item.applied_result?.some(result=>result.revision_id&&result.review_status!=='published'));
  const savedDecisionKey = JSON.stringify(item.decision);
  const documentHint = documentTypeHint(item.source_path);
  const observedCodes = item.local_analysis?.observed_codes ?? [];
  const contentMatchesCandidate = item.candidates.some((candidate) => candidate.evidence.some((entry) => entry.source === 'content'
    && observedCodes.some((code) => code.toLowerCase() === entry.value.toLowerCase())));
  const contentConflict = observedCodes.length > 0 && item.candidates.length > 0 && !contentMatchesCandidate;
  const suggestedCandidate = item.status === 'suggested' && item.candidates.length === 1 && !contentConflict ? item.candidates[0] : null;
  const suggestedCandidateKey = suggestedCandidate ? `${suggestedCandidate.groupId}:${suggestedCandidate.variantId}` : '';

  useEffect(() => {
    if(draft)return;
    if (item.decision?.attachments) {
      setAttachments(item.decision.attachments);
    } else if (contentConflict && !manuallyChosen.current) {
      setAttachments([]);
    } else if (suggestedCandidate && !manuallyChosen.current) {
      setAttachments([isImage
        ? { kind: 'image', product_group_id: suggestedCandidate.groupId, product_variant_id: suggestedCandidate.variantId, set_thumbnail: false }
        : { kind: 'document', product_group_id: suggestedCandidate.groupId, product_variant_id: suggestedCandidate.variantId, document_type: documentHint }]);
    }
  }, [savedDecisionKey, suggestedCandidateKey, item.status, contentConflict]);

  useEffect(()=>{onDraftChange?.({attachments,targetNames});},[attachments,targetNames]);


  function addTarget(groupId: string, variantId: string | null, name?: string) {
    manuallyChosen.current = true;
    if (name) setTargetNames(current => ({ ...current, [groupId]: name }));
    const next: MediaAttachment = isImage
      ? { kind: 'image', product_group_id: groupId, product_variant_id: variantId, set_thumbnail: false }
      : { kind: 'document', product_group_id: groupId, product_variant_id: variantId, document_type: documentHint };
    setAttachments(current => addingTarget ? current.some(entry => entry.product_group_id === groupId && entry.product_variant_id === variantId) ? current : [...current, next] : [next]);
    setAddingTarget(false); setShowSearch(false);
  }

  return <article className={embedded ? styles.itemEditor : 'rounded-xl border border-border bg-card p-4 space-y-4'} data-media-item={item.id}>
    <div className={styles.itemPreview}>
      <MediaFilePreview item={item} />
      <div className="min-w-0 flex-1">
        {!embedded&&<h3 className="break-words font-semibold text-text">{item.original_filename}</h3>}
        <div className="text-sm text-muted-foreground">{isImage ? 'Ảnh sản phẩm' : 'Tài liệu PDF'} · {isDuplicateMedia(item)?'Trùng':needsProductReview?'Bản sửa cần xử lý':itemStatusLabels[item.status]}</div>
        {item.error_message && <div className="mt-1 text-sm text-red-600">{item.error_message}</div>}
      </div>
    </div>

    <div className={styles.itemDestination}>
    {!locked&&<header className={styles.assignmentHeading}><span>Sản phẩm nhận tệp</span><h3>{attachments.length?'Kiểm tra sản phẩm trước khi lưu':isImage?'Ảnh này thuộc sản phẩm nào?':'Tài liệu này thuộc sản phẩm nào?'}</h3></header>}
    {locked&&item.status==='skipped'&&<p role="status" className="rounded-lg bg-muted p-3 text-sm">Đã bỏ qua tệp này. Tệp chưa được gán vào sản phẩm.</p>}
    {locked && item.status !== 'skipped' && item.status !== 'applied' && (
      <p className="text-sm text-muted-foreground">Tệp chưa được gán vào sản phẩm.</p>
    )}
    {item.status === 'applied' && <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-3 text-sm text-emerald-950" role="status">
      <strong className="block">{isDuplicateMedia(item)?'Tệp đã có trên sản phẩm, không thêm lại':hasProductReview?'Kết quả duyệt':'Đã gán tệp vào sản phẩm'}</strong>
      {item.applied_result?.length ? item.applied_result.map((result) => result.revision_id?<div key={result.record_id} className="mt-1">
        {result.review_status==='pending_review'?'Đã lưu đích gán ảnh; cần người có quyền đưa thay đổi lên website. ':result.review_status==='published'?'Đã thêm ảnh và hiển thị trên website. ':result.review_status==='rejected'?'Thay đổi gán ảnh đã được bỏ; ảnh trên website được giữ nguyên. ':'Chưa xác minh được trạng thái bản sửa. '}
        <Link href={`/product-groups/${result.product_group_id}?revision=${result.revision_id}`} className="font-semibold underline">Xem bản sửa tại sản phẩm</Link>
      </div>:<div key={result.record_id} className="mt-1">
        {result.added ? result.kind === 'image' ? 'Đã gán ảnh vào' : 'Đã lưu PDF riêng tư cho' : 'Đã có trong'}{' '}
        <Link href={`/product-groups/${result.product_group_id}`} className="font-semibold underline">{item.target_labels?.[`${result.product_group_id}:${result.product_variant_id ?? ''}`]?.replace(/^(.+) — \1$/, '$1') ?? 'sản phẩm'}</Link>.
      </div>) : (item.decision?.attachments ?? []).map((entry) => {
        const candidate = item.candidates.find((value) => value.groupId === entry.product_group_id && value.variantId === entry.product_variant_id);
        return <div key={`${entry.product_group_id}:${entry.product_variant_id ?? ''}`} className="mt-1">
          <Link href={`/product-groups/${entry.product_group_id}`} className="font-semibold underline">{candidate ? labelFor(candidate) : item.target_labels?.[`${entry.product_group_id}:${entry.product_variant_id ?? ''}`] ?? 'Xem sản phẩm'}</Link>
        </div>;
      })}
    </div>}

    {!locked && contentConflict && <p className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-900">Mã robot đọc từ nội dung không khớp gợi ý từ tên file/thư mục. Hãy xem file và tự chọn đúng sản phẩm; hệ thống không chọn sẵn đích gán.</p>}
    {!locked && item.local_analysis && item.candidates.length > 0 && !contentConflict && !contentMatchesCandidate && <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">Robot đã xem file nhưng chưa xác minh được mã của gợi ý trong nội dung. Gợi ý vẫn chỉ dựa trên tên file/thư mục.</p>}

    {!locked && item.candidates.length > 0 && (item.candidates.length > 1 || attachments.length === 0) && <div>
      <div className="mb-2 text-sm font-semibold">Gợi ý {item.candidates.length === 1 ? 'một sản phẩm' : `${item.candidates.length} sản phẩm có thể khớp`}</div>
      <div className="grid gap-2">
        {item.candidates.slice(0, 8).map((candidate) => <button key={candidate.variantId} type="button"
          disabled={locked || busy} onClick={() => addTarget(candidate.groupId, candidate.variantId)}
          className="rounded-lg border border-border bg-[#f8fbfd] px-3 py-2.5 text-left text-sm hover:border-primary hover:bg-[#edf5fa] disabled:opacity-50">
          <strong className="block font-semibold text-text">{labelFor(candidate)}</strong>
          <span className="mt-1 block text-xs text-muted-foreground">{evidenceFor(candidate)}</span>
        </button>)}
      </div>
      {!embedded && <p className="mt-2 text-xs text-muted-foreground">Hãy so lại file và sản phẩm trước khi xác nhận.</p>}
    </div>}

    {!locked && (showSearch || attachments.length === 0) && <><MediaProductPicker label={attachments.length?'Tìm sản phẩm khác':'Chọn sản phẩm nhận tệp'} autoFocus={showSearch} busy={busy||!canConfirm} recent={recentProducts} onChoose={product=>{addTarget(product.id,null,product.name);onProductChosen?.(product);}}/>{showSearch&&attachments.length>0&&<button type="button" disabled={busy} className={styles.textButton} onClick={()=>{setShowSearch(false);setAddingTarget(false);}}>Giữ sản phẩm đã chọn</button>}</>}

    {!locked && attachments.length > 0 && <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2 pr-20"><h4 className="text-sm font-semibold">Đích đã chọn</h4><button type="button" disabled={busy} onClick={() => { setAddingTarget(false); setShowSearch(true); }} className="min-h-11 text-sm font-semibold text-primary disabled:opacity-50">Đổi sản phẩm</button></div>
      {attachments.map((entry, index) => {
        const candidate = item.candidates.find((candidate) => candidate.groupId === entry.product_group_id && candidate.variantId === entry.product_variant_id);
        return <div key={`${entry.product_group_id}-${entry.product_variant_id ?? ''}`} className="space-y-2 border-b border-border pb-3 text-sm [overflow-wrap:anywhere]">
          <div className="min-w-0"><strong className="block font-medium">{candidate ? labelFor(candidate) : targetNames[`${entry.product_group_id}:${entry.product_variant_id??''}`] ?? targetNames[entry.product_group_id] ?? item.target_labels?.[`${entry.product_group_id}:${entry.product_variant_id ?? ''}`] ?? 'Sản phẩm đã chọn'}</strong>{candidate && <span className="mt-1 block text-xs text-muted-foreground">{evidenceFor(candidate)}</span>}</div>
          <MediaTargetModel groupId={entry.product_group_id} variantId={entry.product_variant_id} busy={busy} onChange={(id,label)=>{manuallyChosen.current=true;setAttachments(current=>current.map((value,at)=>at===index?{...value,product_variant_id:id}:value));setTargetNames(current=>({...current,[`${entry.product_group_id}:${id??''}`]:`${candidate?.groupName??current[entry.product_group_id]??'Sản phẩm đã chọn'}${label?` · ${label}`:''}`}));}}/>
          <div>
          {isImage ? <details><summary className="min-h-11 cursor-pointer py-3 text-xs text-muted-foreground">Tùy chọn ảnh</summary><label className="flex min-h-11 items-center gap-2"><input type="checkbox" disabled={locked || busy} checked={entry.set_thumbnail === true}
            onChange={(event) => setAttachments((current) => current.map((value, at) => at === index ? { ...value, set_thumbnail: event.target.checked } : value))} /> Ảnh đại diện nếu còn trống</label>
            <button type="button" onClick={() => {manuallyChosen.current=true;setAttachments(current=>current.filter((_,at)=>at!==index));}} disabled={busy} className="min-h-11 text-red-600">Bỏ sản phẩm này</button></details>
            : <label className="grid gap-2">Loại tài liệu<select aria-label="Loại tài liệu" disabled={locked || busy} value={entry.document_type ?? 'other'} onChange={(event) => setAttachments((current) => current.map((value, at) => at === index ? { ...value, document_type: event.target.value } : value))}
              className="min-h-11 rounded border border-border bg-background px-3">{documentTypes.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>}
          </div>
        </div>;
      })}
    </div>}

    {!locked && attachments.length > 0 && <details><summary className="min-h-11 cursor-pointer py-3 text-xs text-muted-foreground">Tệp dùng cho nhiều sản phẩm</summary><button type="button" disabled={busy} onClick={() => { setAddingTarget(true); setShowSearch(true); }} className="min-h-11 text-sm text-primary disabled:opacity-50">Gán thêm sản phẩm khác</button></details>}
    {!locked&&<p className="text-sm text-muted-foreground">{!attachments.length?'Chọn sản phẩm ở trên để bật nút lưu.':isImage?canPublish?'Lưu ảnh vào sản phẩm. Nếu sản phẩm đang hiển thị, ảnh trên website sẽ được cập nhật.':'Lưu ảnh vào sản phẩm; thay đổi của sản phẩm đang hiển thị sẽ chờ duyệt.':'Lưu tài liệu vào sản phẩm ở chế độ riêng tư.'}</p>}
    {!locked && <div className={styles.singleActions}>
      {canConfirm && <button type="button" disabled={busy || attachments.length === 0} onClick={() => void onConfirm(item.id, { mode: 'attach', attachments })}
        className="min-h-11 rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground disabled:opacity-50">{isImage?'Lưu ảnh vào sản phẩm':'Lưu tài liệu vào sản phẩm'}</button>}
      <button type="button" disabled={busy} onClick={() => void onConfirm(item.id, { mode: 'skip' })}
        className="min-h-11 rounded-lg border border-border px-4 py-2 text-sm disabled:opacity-50">Bỏ qua tệp</button>
    </div>}
    {!locked&&canConfirm&&<p className={styles.pickerHint}>Lưu thành công sẽ tự chuyển sang tệp cần xử lý tiếp theo.</p>}
    {!locked&&(item.local_analysis||canAnalyzeLocally)&&<details className={styles.analysisDetails}><summary>{item.local_analysis?`AI đọc mã: ${item.local_analysis.observed_codes.length?item.local_analysis.observed_codes.join(', '):'chưa thấy mã rõ ràng'}`:'Cần hỗ trợ nhận diện tệp?'}</summary>{item.local_analysis&&<><p>{item.local_analysis.description||'Chưa mô tả được nội dung.'}</p>{item.local_analysis.uncertainty&&<p>Cần kiểm tra: {item.local_analysis.uncertainty}</p>}</>}{canAnalyzeLocally&&<button type="button" disabled={busy} onClick={()=>void onAnalyzeLocally(item.id)}>AI đọc tệp này</button>}</details>}
    {!locked && !isImage && <p className="text-xs text-muted-foreground">PDF được lưu riêng tư, cần duyệt để hiển thị trên website.</p>}
    {!locked && isImage && !canPublish && <p className="text-xs text-muted-foreground">Ảnh của sản phẩm đang công bố sẽ gửi chờ duyệt.</p>}
    </div>
  </article>;
}

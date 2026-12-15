'use client';

import {useState} from 'react';
import {ArrowRight, Search} from '@/components/icons';
import {MediaItemCard, type MediaItemDraft} from './MediaItemCard';
import {MediaThumbnail} from './MediaThumbnail';
import {ErrorMessagePanel} from '@/components/ui/ErrorMessagePanel';
import type {MediaAttachment, MediaBatchDetail, MediaItem} from './mediaAssistantTypes';
import type {MediaAnalysisJob} from './MediaAnalysisQueue';
import styles from './mediaReview.module.css';

export function mediaItemOutcome(item: MediaItem) {
  if (item.status === 'skipped') return 'Đã bỏ qua';
  if (item.status === 'applied') {
    if (item.applied_result?.some(result => result.review_status === 'rejected')) return 'Thay đổi đã bị từ chối';
    if (item.applied_result?.some(result => result.revision_id && result.review_status !== 'published')) return 'Đã lưu · cần duyệt';
    return item.mime_type === 'application/pdf' ? 'Đã lưu tài liệu' : 'Đã lưu ảnh';
  }
  if (item.status === 'confirmed') return 'Đã chọn đích · chưa lưu';
  if (item.status === 'failed') return 'Lưu chưa thành công';
  if (item.status === 'suggested') return 'Có gợi ý · cần kiểm tra';
  return 'Cần chọn sản phẩm';
}

// Drafts are scoped to both the file and the source state that was reviewed.
const stamp = (item: MediaItem) => JSON.stringify([item.status,item.decision,item.candidates,item.local_analysis]);

export function MediaReviewWorkspace({detail,selectedId,onSelect,busy,jobs,canImage,canDocument,canPublish,canAnalyze,onConfirm,onAnalyze,error}: {
  detail: MediaBatchDetail; selectedId: string; onSelect: (id:string)=>void; busy:boolean; jobs:MediaAnalysisJob[];
  canImage:boolean; canDocument:boolean; canPublish:boolean; canAnalyze:boolean;
  onConfirm:(id:string,decision:{mode:'skip'|'attach';attachments?:MediaAttachment[]})=>Promise<void>;
  onAnalyze:(id:string)=>Promise<void>;
  error?:unknown;
}) {
  const [filter,setFilter]=useState<'pending'|'all'>('pending');
  const [query,setQuery]=useState('');
  const [drafts,setDrafts]=useState<Record<string,{stamp:string;value:MediaItemDraft}>>({});
  const pending=detail.items.filter(item=>!['applied','skipped'].includes(item.status));
  const visible=(filter==='pending'?pending:detail.items).filter(item=>`${item.original_filename} ${item.source_path}`.toLocaleLowerCase('vi').includes(query.toLocaleLowerCase('vi')));
  const selected=detail.items.find(item=>item.id===selectedId)??pending[0]??detail.items[0];
  const position=selected?detail.items.findIndex(item=>item.id===selected.id):-1;
  const activeJob=selected&&jobs.some(job=>job.item_id===selected.id&&['queued','running'].includes(job.status));
  return <section className={styles.workspace} aria-label="Kiểm tra từng tệp">
    <aside className={styles.files} aria-label="Danh sách tệp trong đợt">
      <header><strong>Tệp trong đợt</strong><span>{pending.length} cần xử lý / {detail.items.length}</span></header>
      <div className={styles.filters} role="group" aria-label="Lọc tệp"><button type="button" aria-pressed={filter==='pending'} onClick={()=>setFilter('pending')}>Cần xử lý ({pending.length})</button><button type="button" aria-pressed={filter==='all'} onClick={()=>setFilter('all')}>Tất cả</button></div>
      <label className={styles.search}><Search size={17}/><input type="search" aria-label="Tìm tệp trong đợt" placeholder="Tìm tên tệp…" value={query} onChange={event=>setQuery(event.target.value)}/></label>
      <div className={styles.fileList}>{visible.map(item=><button type="button" key={item.id} disabled={busy} aria-current={selected?.id===item.id?'true':undefined} onClick={()=>onSelect(item.id)}>
        <MediaThumbnail file={{id:item.file_id,original_filename:item.original_filename,mime_type:item.mime_type}}/>
        <span><strong>{item.original_filename}</strong><small>{mediaItemOutcome(item)}</small></span>
      </button>)}{!visible.length&&<p>{query?'Không có tệp khớp tên này.':'Đã xử lý hết. Chọn Tất cả để xem kết quả.'}</p>}</div>
    </aside>
    <div className={styles.inspector}>
      {selected&&<><header className={styles.fileHeader}><div><span>Tệp {position+1} / {detail.items.length}</span><h2>{selected.original_filename}</h2>{selected.source_path!==selected.original_filename&&<p>{selected.source_path}</p>}</div><nav aria-label="Chuyển tệp"><button type="button" aria-label="Tệp trước" disabled={busy||position<=0} onClick={()=>onSelect(detail.items[position-1].id)}>Trước</button><button type="button" aria-label="Tệp tiếp theo" disabled={busy||position>=detail.items.length-1} onClick={()=>onSelect(detail.items[position+1].id)}>Tiếp <ArrowRight size={16}/></button></nav></header>
      {activeJob&&<p className={styles.job} role="status">NIA đang đọc {selected.original_filename}. Chờ đọc xong để kiểm tra đích gán.</p>}
      {Boolean(error)&&<div className="mb-4"><ErrorMessagePanel error={error} compact/></div>}
      <MediaItemCard key={`${selected.id}:${stamp(selected)}`} item={selected} embedded readOnly={detail.batch.status==='applied'} busy={busy||Boolean(activeJob)} canConfirm={selected.mime_type.startsWith('image/')?canImage:canDocument} canPublish={canPublish}
        draft={drafts[selected.id]?.stamp===stamp(selected)?drafts[selected.id].value:undefined}
        onDraftChange={value=>setDrafts(previous=>({...previous,[selected.id]:{stamp:stamp(selected),value}}))}
        canAnalyzeLocally={canAnalyze&&!activeJob&&['pending','suggested','unmatched'].includes(selected.status)&&selected.mime_type!=='image/svg+xml'} onConfirm={onConfirm} onAnalyzeLocally={onAnalyze}/></>}
    </div>
  </section>;
}

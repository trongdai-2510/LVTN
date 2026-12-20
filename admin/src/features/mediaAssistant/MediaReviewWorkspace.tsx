'use client';

import {useEffect,useRef,useState} from 'react';
import {ArrowRight, Search} from '@/components/icons';
import {MediaItemCard, type MediaItemDraft} from './MediaItemCard';
import {MediaThumbnail} from './MediaThumbnail';
import {MediaBulkAssignment} from './MediaBulkAssignment';
import {normalizeTaskText, type MediaTask} from './mediaTask';
import {ErrorMessagePanel} from '@/components/ui/ErrorMessagePanel';
import {isDuplicateMedia} from './mediaAssistantTypes';
import type {MediaAttachment, MediaBatchDetail, MediaItem, ProductChoice} from './mediaAssistantTypes';
import type {MediaAnalysisJob} from './MediaAnalysisQueue';
import styles from './mediaReview.module.css';

export function mediaItemOutcome(item: MediaItem) {
  if (item.status === 'skipped') return 'Đã bỏ qua';
  if (isDuplicateMedia(item)) return 'Trùng · không thêm lại';
  if (item.status === 'applied') {
    if (item.applied_result?.some(result => result.review_status === 'rejected')) return 'Thay đổi đã bị từ chối';
    if (item.applied_result?.some(result => result.revision_id && result.review_status !== 'published')) return 'Đã lưu · cần duyệt';
    return item.mime_type === 'application/pdf' ? 'Đã lưu tài liệu' : 'Đã lưu ảnh';
  }
  if (item.status === 'confirmed') return 'Đã chọn đích · chưa lưu';
  if (item.status === 'failed') return 'Lưu chưa thành công';
  if (item.candidates.length > 1) return `Có ${item.candidates.length} gợi ý · chọn sản phẩm`;
  if (item.status === 'suggested') return 'Có gợi ý · cần kiểm tra';
  return 'Cần chọn sản phẩm';
}

// Drafts are scoped to both the file and the source state that was reviewed.
const stamp = (item: MediaItem) => JSON.stringify([item.status,item.decision,item.candidates,item.local_analysis]);

export function MediaReviewWorkspace({detail,selectedId,onSelect,busy,jobs,canImage,canDocument,canPublish,canAnalyze,onConfirm,onAnalyze,error,onAssign,onStop,progress,assignmentError,results}: {
  detail: MediaBatchDetail; selectedId: string; onSelect: (id:string)=>void; busy:boolean; jobs:MediaAnalysisJob[];
  canImage:boolean; canDocument:boolean; canPublish:boolean; canAnalyze:boolean;
  onConfirm:(id:string,decision:{mode:'skip'|'attach';attachments?:MediaAttachment[]},scope?:string[])=>Promise<void>;
  onAnalyze:(id:string)=>Promise<void>;
  onAssign:(tasks:MediaTask[])=>void;onStop:()=>void;progress:string;assignmentError:string;results:Record<string,string>;
  error?:unknown;
}) {
  const [chosenFilter,setFilter]=useState<'pending'|'all'|'review'>('pending');
  const [query,setQuery]=useState('');
  const [folder,setFolder]=useState('');
  const [bulkMode,setSelectionMode]=useState(false);
  const [selection,setSelection]=useState<Record<string,MediaItem>>({});
  const [selectionEpoch,setSelectionEpoch]=useState(0);
  const [recent,setRecent]=useState<ProductChoice[]>([]);
  const [drafts,setDrafts]=useState<Record<string,{stamp:string;value:MediaItemDraft}>>({});
  const fileList = useRef<HTMLDivElement>(null);
  const pending=detail.items.filter(item=>!['applied','skipped'].includes(item.status));
  const awaitingReview=detail.items.filter(item=>item.applied_result?.some(result=>result.revision_id&&result.review_status!=='published'));
  const filter = (chosenFilter==='pending'&&!pending.length)||(chosenFilter==='review'&&!awaitingReview.length) ? 'all' : chosenFilter;
  const folderFor=(item:MediaItem)=>item.source_path.replace(/\\/g,'/').split('/').slice(0,-1).join('/');
  const folders=[...new Set(detail.items.map(folderFor).filter(Boolean))];
  const visible=(filter==='pending'?pending:filter==='review'?awaitingReview:detail.items).filter(item=>(!folder||folderFor(item)===folder)&&normalizeTaskText(`${item.original_filename} ${item.source_path}`).includes(normalizeTaskText(query)));
  const selected=detail.items.find(item=>item.id===selectedId)??pending[0]??detail.items[0];
  const position=selected?detail.items.findIndex(item=>item.id===selected.id):-1;
  const visiblePosition=visible.findIndex(item=>item.id===selected?.id);
  const activeJob=selected&&jobs.some(job=>job.item_id===selected.id&&['queued','running'].includes(job.status));
  const selectable=(item:MediaItem)=>['pending','suggested','unmatched','failed','confirmed'].includes(item.status)&&detail.batch.status!=='applied'&&(item.mime_type.startsWith('image/')?canImage:canDocument)&&!jobs.some(job=>job.item_id===item.id&&['queued','running'].includes(job.status));
  const available=visible.filter(selectable);
  const selectionMode = bulkMode && pending.length > 0;
  const selectedItems=Object.values(selection);
  const selectedCount=selectedItems.filter(item=>!['applied','skipped'].includes(detail.items.find(current=>current.id===item.id)?.status??'')).length;
  const allVisible=available.length>0&&available.every(item=>Boolean(selection[item.id]));
  const visibleIds=visible.map(item=>item.id).join(',');
  useEffect(()=>{
    if(selectionMode)return;
    const list=fileList.current, row=list?.querySelector<HTMLElement>('[aria-current="true"]');
    if(!list||!row)return;
    const bounds=list.getBoundingClientRect(), current=row.getBoundingClientRect();
    if(current.top<bounds.top)list.scrollTop+=current.top-bounds.top;
    else if(current.bottom>bounds.bottom)list.scrollTop+=current.bottom-bounds.bottom;
  },[selected?.id,visibleIds,selectionMode]);
  function remember(product:ProductChoice){setRecent(previous=>[product,...previous.filter(entry=>entry.id!==product.id)].slice(0,3));}
  function toggle(item:MediaItem){setSelection(previous=>{const next={...previous};if(next[item.id])delete next[item.id];else next[item.id]=item;return next;});}
  return <section className={styles.workspace} aria-label="Kiểm tra từng tệp">
    {(selectionMode || pending.length>1 && (canImage || canDocument)) && <div className={styles.workspaceTools}><div><strong>{selectionMode?`Đã chọn ${selectedCount} tệp`:'Nhiều ảnh cùng một sản phẩm?'}</strong>{!selectionMode&&<span>Chọn nhiều tệp để gán một lần, hoặc kiểm tra từng tệp bên dưới.</span>}</div>{(canImage||canDocument)&&<button type="button" disabled={busy} aria-pressed={selectionMode} onClick={()=>setSelectionMode(value=>!value)}>{selectionMode?'Quay lại từng tệp':'Chọn nhiều tệp'}</button>}</div>}
    <aside className={styles.files} aria-label="Danh sách tệp trong đợt">
      <header><strong>Tệp trong đợt</strong><span>{pending.length} cần xử lý / {detail.items.length}</span></header>
      <div className={styles.filters} role="group" aria-label="Lọc tệp">{pending.length>0&&<button type="button" disabled={busy} aria-pressed={filter==='pending'} onClick={()=>setFilter('pending')}>Cần xử lý ({pending.length})</button>}{awaitingReview.length>0&&<button type="button" disabled={busy} aria-pressed={filter==='review'} onClick={()=>setFilter('review')}>Bản sửa ({awaitingReview.length})</button>}<button type="button" disabled={busy} aria-pressed={filter==='all'} onClick={()=>setFilter('all')}>Tất cả</button></div>
      <label className={styles.search}><Search size={17}/><input type="search" aria-label="Tìm tệp trong đợt" placeholder="Tìm tên tệp…" disabled={busy} value={query} onChange={event=>setQuery(event.target.value)}/></label>
      {folders.length>1&&<select className={styles.folderFilter} aria-label="Lọc thư mục tệp" value={folder} disabled={busy} onChange={event=>setFolder(event.target.value)}><option value="">Tất cả thư mục</option>{folders.map(path=><option key={path} value={path}>{path}</option>)}</select>}
      {selectionMode&&<div className={styles.selectionTools}><label><input type="checkbox" ref={node=>{if(node)node.indeterminate=!allVisible&&available.some(item=>Boolean(selection[item.id]));}} disabled={busy||!available.length} checked={allVisible} onChange={()=>setSelection(previous=>{const next={...previous};available.forEach(item=>{if(allVisible)delete next[item.id];else next[item.id]=item;});return next;})}/>Chọn {available.length} tệp đang hiện</label><button type="button" disabled={busy||!selectedItems.length} onClick={()=>{setSelection({});setSelectionEpoch(value=>value+1);}}>Bỏ chọn tất cả</button></div>}
      <div ref={fileList} className={styles.fileList}>{visible.map(item=><div key={item.id} className={styles.fileRow} data-selected={selectionMode?Boolean(selection[item.id]):selected?.id===item.id}>
        {selectionMode&&<label className={styles.fileCheckbox}><input type="checkbox" aria-label={`Chọn ${item.original_filename}`} disabled={busy||!selectable(item)} checked={Boolean(selection[item.id])} onChange={()=>toggle(item)}/></label>}
        <button type="button" disabled={busy||(selectionMode&&!selectable(item))} aria-current={!selectionMode&&selected?.id===item.id?'true':undefined} onClick={()=>{if(selectionMode)toggle(item);else onSelect(item.id);}}>
        <MediaThumbnail file={{id:item.file_id,original_filename:item.original_filename,mime_type:item.mime_type}}/>
        <span><strong>{item.original_filename}</strong><small>{mediaItemOutcome(item)}</small></span>
      </button></div>)}{!visible.length&&<p>{query||folder?'Không có tệp khớp bộ lọc này.':'Đã xử lý hết. Chọn Tất cả để xem kết quả.'}</p>}</div>
    </aside>
    <div className={styles.inspector}>
      <div hidden={!selectionMode}><MediaBulkAssignment key={selectionEpoch} items={selectedItems} detail={detail} jobs={jobs} busy={busy} canPublish={canPublish} recent={recent} onProduct={remember} onRemove={id=>setSelection(previous=>Object.fromEntries(Object.entries(previous).filter(([key])=>key!==id)))} onAssign={onAssign} onInspect={id=>{onSelect(id);setSelectionMode(false);}} onStop={onStop} progress={progress} error={assignmentError} results={results}/></div>
      {!selectionMode&&selected&&<><header className={styles.fileHeader}><div><span>{visiblePosition>=0?`${visiblePosition+1} / ${visible.length} tệp đang lọc`:`Tệp ${position+1} / ${detail.items.length}`}</span><h2>{selected.original_filename}</h2>{selected.source_path!==selected.original_filename&&<details className={styles.sourcePath}><summary>Xem đường dẫn thư mục</summary><p>{selected.source_path}</p></details>}</div><nav aria-label="Chuyển tệp"><button type="button" aria-label="Tệp trước" disabled={busy||visiblePosition<=0} onClick={()=>onSelect(visible[visiblePosition-1].id)}>Trước</button><button type="button" aria-label="Tệp tiếp theo" disabled={busy||!visible.length||visiblePosition>=visible.length-1} onClick={()=>onSelect(visible[visiblePosition+1].id)}>Tiếp <ArrowRight size={16}/></button></nav></header>
      {visiblePosition<0&&<p className={styles.outsideFilter}>Tệp đang xem nằm ngoài bộ lọc. <button type="button" disabled={busy} onClick={()=>{setFilter('all');setQuery('');setFolder('');}}>Hiện tệp trong danh sách</button></p>}
      {activeJob&&<p className={styles.job} role="status">NIA đang đọc {selected.original_filename}. Chờ đọc xong để kiểm tra đích gán.</p>}
      {Boolean(error)&&<div className="mb-4"><ErrorMessagePanel error={error} compact/></div>}
      <MediaItemCard key={`${selected.id}:${stamp(selected)}`} item={selected} embedded readOnly={detail.batch.status==='applied'} busy={busy||Boolean(activeJob)} canConfirm={selected.mime_type.startsWith('image/')?canImage:canDocument} canPublish={canPublish} recentProducts={recent} onProductChosen={remember}
        draft={drafts[selected.id]?.stamp===stamp(selected)?drafts[selected.id].value:undefined}
        onDraftChange={value=>setDrafts(previous=>({...previous,[selected.id]:{stamp:stamp(selected),value}}))}
        canAnalyzeLocally={canAnalyze&&!activeJob&&['pending','suggested','unmatched'].includes(selected.status)&&selected.mime_type!=='image/svg+xml'} onConfirm={(id,decision)=>onConfirm(id,decision,visible.map(item=>item.id))} onAnalyzeLocally={onAnalyze}/></>}
    </div>
  </section>;
}

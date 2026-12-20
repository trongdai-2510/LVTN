'use client';

import {useEffect,useRef,useState} from 'react';
import {apiClient} from '@/lib/api-client';
import {endpoints} from '@/lib/api-endpoints';
import {ArrowRight,CheckCircle2,Search} from '@/components/icons';
import {MediaThumbnail} from './MediaThumbnail';
import {makeTask,targetFromCandidates,taskIsCurrent,type MediaTask} from './mediaTask';
import {isDuplicateMedia, mediaSaveHint} from './mediaAssistantTypes';
import type {MediaBatchDetail,MediaItem,ProductChoice} from './mediaAssistantTypes';
import type {MediaAnalysisJob} from './MediaAnalysisQueue';
import styles from './mediaPlan.module.css';

function ProductPicker({count,busy,onChoose}:{count:number;busy:boolean;onChoose:(product:ProductChoice)=>void}){
  const[query,setQuery]=useState(''),[results,setResults]=useState<ProductChoice[]>([]),[loading,setLoading]=useState(false),[error,setError]=useState('');
  const generation=useRef(0);
  useEffect(()=>{
    const current=++generation.current;setResults([]);setError('');setLoading(false);
    if(query.trim().length<2)return;
    const timer=setTimeout(()=>{setLoading(true);void apiClient.get<{items:ProductChoice[]}>(`${endpoints.songThanh.productGroups}?${new URLSearchParams({q:query.trim(),page_size:'12',deleted_scope:'active'})}`).then(data=>{if(current===generation.current)setResults(data.items);}).catch(()=>{if(current===generation.current)setError('Chưa tìm được sản phẩm. Thử lại tên hoặc mã.');}).finally(()=>{if(current===generation.current)setLoading(false);});},250);
    return()=>{clearTimeout(timer);generation.current++;};
  },[query]);
  return <div className={styles.picker}><label><span>Chọn một sản phẩm cho {count} tệp</span><div><Search size={17}/><input type="search" disabled={busy} value={query} placeholder="Nhập tên hoặc mã sản phẩm…" onChange={event=>setQuery(event.target.value)}/></div></label>
    {loading&&<p role="status">Đang tìm…</p>}{error&&<p role="alert">{error}</p>}
    {!loading&&query.trim().length>=2&&<div className={styles.pickerResults}>{results.map(product=><button type="button" key={product.id} disabled={busy} onClick={()=>{onChoose(product);setQuery('');}}><span>{product.name}</span><span>Chọn cho {count} tệp<ArrowRight size={15}/></span></button>)}{!results.length&&!error&&<p>Không thấy sản phẩm. Thử tên hoặc mã khác.</p>}</div>}
  </div>;
}

export function MediaBatchPlan({detail,jobs,busy,canImage,canDocument,canPublish,onAssign,onInspect,onStop,progress,error,results}:{
  detail:MediaBatchDetail;jobs:MediaAnalysisJob[];busy:boolean;canImage:boolean;canDocument:boolean;canPublish:boolean;
  onAssign:(tasks:MediaTask[])=>void;onInspect:(id:string)=>void;onStop:()=>void;progress:string;error:string;results:Record<string,string>;
}){
  const[manual,setManual]=useState<Record<string,MediaTask>>({}),[excluded,setExcluded]=useState<string[]>([]),[tab,setTab]=useState<'plan'|'done'>('plan');
  const active=(item:MediaItem)=>jobs.some(job=>job.item_id===item.id&&['queued','running'].includes(job.status));
  const canAssign=(item:MediaItem)=>item.mime_type.startsWith('image/')?canImage:canDocument;
  const pending=detail.items.filter(item=>['pending','suggested','unmatched','failed'].includes(item.status));
  const tasks=pending.filter(item=>canAssign(item)&&!active(item)&&!excluded.includes(item.id)).map(item=>manual[item.id]&&taskIsCurrent(manual[item.id],detail)?manual[item.id]:item.status==='suggested'?targetFromCandidates(item,''):null).filter((task):task is MediaTask=>Boolean(task));
  const taskMap=new Map(tasks.map(task=>[task.itemId,task]));
  const unknown=pending.filter(item=>!taskMap.has(item.id)&&!excluded.includes(item.id));
  const done=detail.items.filter(item=>!pending.includes(item));
  const groups=new Map<string,{title:string;tasks:MediaTask[]}>();
  for(const task of tasks){const key=`${task.attachment.product_group_id}:${task.attachment.product_variant_id??''}`;const group=groups.get(key)??{title:task.targetName,tasks:[]};group.tasks.push(task);groups.set(key,group);}
  const folders=new Map<string,MediaItem[]>();
  for(const item of unknown){const folder=item.source_path.replace(/\\/g,'/').split('/').slice(0,-1).join('/')||'Tệp chưa nhận ra sản phẩm';folders.set(folder,[...(folders.get(folder)??[]),item]);}
  function choose(items:MediaItem[],product:ProductChoice){
    setManual(previous=>({...previous,...Object.fromEntries(items.filter(item=>canAssign(item)&&!active(item)).map(item=>[item.id,makeTask(item,product.id,null,product.name,'Bạn chọn chung sản phẩm cho nhóm tệp',item.local_analysis?.observed_codes.length?`Mã đọc từ tệp: ${item.local_analysis.observed_codes.join(', ')}. Kiểm tra đúng sản phẩm trước khi thêm.`:undefined)]))}));
  }
  function tile(item:MediaItem,task?:MediaTask){return <li key={item.id} className={styles.tile}>
    <button type="button" className={styles.previewButton} disabled={busy} onClick={()=>onInspect(item.id)} aria-label={`Xem và sửa ${item.original_filename}`}><MediaThumbnail file={{id:item.file_id,original_filename:item.original_filename,mime_type:item.mime_type}} className="h-24 w-full [&_img]:object-contain"/><strong title={item.source_path}>{item.original_filename}</strong><span>{item.mime_type==='application/pdf'?'PDF · xem tài liệu':'Xem ảnh / đổi sản phẩm'}</span></button>
    {task?.warning&&<p className={styles.warning}>{task.warning}</p>}{results[item.id]&&<p role="status" className={styles.result}>{results[item.id]}</p>}
    {task&&<button className={styles.defer} type="button" disabled={busy} onClick={()=>setExcluded(previous=>[...previous,item.id])}>Để sau</button>}
  </li>;}
  return <section className={styles.plan} aria-label="Kiểm tra và gán tệp">
    <header className={styles.planHeader}><div><span className={styles.eyebrow}>Gán theo nhóm sản phẩm</span><h2>Kiểm tra các nhóm trước khi lưu</h2></div><nav aria-label="Tiến độ gán tệp"><button type="button" aria-pressed={tab==='plan'} onClick={()=>setTab('plan')}>Cần gán <strong>{pending.length}</strong></button><button type="button" aria-pressed={tab==='done'} onClick={()=>setTab('done')}>Đã xử lý <strong>{done.length}</strong></button></nav></header>
    {tab==='plan'?<>
      {!pending.length&&<div className={styles.empty}><CheckCircle2 size={28}/><h3>Đã xử lý hết tệp trong lượt này</h3><button type="button" onClick={()=>setTab('done')}>Xem kết quả</button></div>}
      <div className={styles.planBody} data-single={groups.size===0||unknown.length===0||undefined}>
      {groups.size>0&&<div className={styles.planReady}>
      {groups.size>0&&<div className={styles.readyHeading}><CheckCircle2 size={18}/><span><strong>{tasks.length} tệp đã có sản phẩm</strong> · kiểm tra các nhóm bên dưới rồi thêm một lần</span></div>}
      {Array.from(groups).map(([key,group])=><section className={styles.group} key={key} aria-label={`Gán vào ${group.title}`}><header><div><span>Sản phẩm nhận tệp</span><h3>{group.title}</h3><p>{group.tasks.length} tệp{group.tasks[0].attachment.product_variant_id?` · ${detail.items.find(item=>item.id===group.tasks[0].itemId)?.candidates.find(candidate=>candidate.variantId===group.tasks[0].attachment.product_variant_id)?.variantName??'Theo model đã nhận ra'}`:' · đích gán chung của sản phẩm'}</p></div><button type="button" disabled={busy} onClick={()=>{const ids=group.tasks.map(task=>task.itemId);setManual(previous=>Object.fromEntries(Object.entries(previous).filter(([id])=>!ids.includes(id))));setExcluded(previous=>[...new Set([...previous,...ids])]);}}>Để nhóm này lại</button></header><details className={styles.changeGroup}><summary>Đổi sản phẩm cho cả nhóm</summary><ProductPicker count={group.tasks.length} busy={busy} onChoose={product=>choose(group.tasks.map(task=>detail.items.find(item=>item.id===task.itemId)!),product)}/></details><ul className={styles.contactSheet}>{group.tasks.map(task=>tile(detail.items.find(item=>item.id===task.itemId)!,task))}</ul></section>)}
      </div>}
      {unknown.length>0&&<section className={styles.exceptions} aria-label="Chọn sản phẩm cho tệp chưa nhận ra"><div className={styles.exceptionHeading}><h3>{unknown.length} tệp cần chọn sản phẩm</h3><p>Ảnh cùng sản phẩm? Chọn một lần cho cả nhóm.</p></div>{folders.size>1&&<details className={styles.sharedPicker}><summary>Chọn chung sản phẩm cho toàn bộ {unknown.length} tệp</summary><ProductPicker count={unknown.filter(item=>canAssign(item)&&!active(item)).length} busy={busy} onChoose={product=>choose(unknown,product)}/></details>}
        {Array.from(folders).map(([folder,items])=><div className={styles.unknownGroup} key={folder}><h4>{folder}<span>{items.length} tệp</span></h4>{items.some(item=>canAssign(item)&&!active(item))&&<ProductPicker count={items.filter(item=>canAssign(item)&&!active(item)).length} busy={busy} onChoose={product=>choose(items,product)}/>}<ul className={styles.contactSheet}>{items.map(item=><li key={item.id} className={styles.tile}><button type="button" disabled={busy} className={styles.previewButton} onClick={()=>onInspect(item.id)} aria-label={`Xem và sửa ${item.original_filename}`}><MediaThumbnail file={{id:item.file_id,original_filename:item.original_filename,mime_type:item.mime_type}} className="h-20 w-full"/><strong>{item.original_filename}</strong><span>{active(item)?'AI đang đọc…':!canAssign(item)?'Cần quyền gán tệp':item.candidates.length>1?'Có nhiều sản phẩm khớp · chọn lại':'Xem và chọn riêng'}</span></button></li>)}</ul></div>)}
      </section>}
      </div>
      {pending.some(item=>excluded.includes(item.id))&&<button type="button" className={styles.restore} disabled={busy} onClick={()=>{setManual(previous=>Object.fromEntries(Object.entries(previous).filter(([id])=>!excluded.includes(id))));setExcluded([]);}}>Hiện lại {excluded.filter(id=>pending.some(item=>item.id===id)).length} tệp đã để sau</button>}
    </>:<div className={styles.doneList}>{done.map(item=><div key={item.id}><MediaThumbnail file={{id:item.file_id,original_filename:item.original_filename,mime_type:item.mime_type}}/><div><strong>{item.original_filename}</strong><span>{isDuplicateMedia(item)?'Trùng · không thêm lại':item.status==='skipped'?'Đã bỏ qua':item.status==='confirmed'?'Đã chọn sản phẩm · chưa lưu':item.applied_result?.some(entry=>entry.review_status==='pending_review')?'Đã lưu · chưa đưa lên website':item.applied_result?.some(entry=>entry.review_status==='rejected')?'Thay đổi đã được bỏ · cần chọn và gán lại':'Đã thêm vào sản phẩm'}</span></div><button type="button" onClick={()=>onInspect(item.id)}>Xem kết quả<ArrowRight size={16}/></button></div>)}{!done.length&&<p className={styles.empty}>Chưa có tệp đã xử lý.</p>}</div>}
    <footer data-page-actions className={styles.applyBar}>
      <div><strong>{tasks.length} tệp / {groups.size} nhóm sản phẩm</strong><p>{mediaSaveHint(canPublish, tasks.some(task=>task.attachment.kind==='image'), tasks.some(task=>task.attachment.kind==='document'))}</p>{progress&&<p role="status">{progress}</p>}{error&&<p role="alert" className={styles.warning}>{error}</p>}{Object.keys(results).length>0&&!busy&&!error&&<p role="status">Đã xử lý {Object.keys(results).length} tệp. Kiểm tra kết quả trong mục Đã xử lý.</p>}</div>
      {busy&&progress?<button type="button" onClick={onStop}>Dừng sau tệp hiện tại</button>:<button type="button" className={styles.applyButton} disabled={busy||!tasks.length} onClick={()=>onAssign(tasks)}>{`Gán ${tasks.length} tệp vào sản phẩm`}<ArrowRight size={17}/></button>}
    </footer>
  </section>;
}

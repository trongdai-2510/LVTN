'use client';
import Link from 'next/link';
import {useEffect,useState} from 'react';
import {ArrowRight,Search,Pencil,FileImage} from '@/components/icons';
import {AssistantMascot} from '@/features/mediaAssistant/AssistantMascot';
import {MEDIA_BATCH_UPDATED_EVENT,type MediaBatchDetail} from '@/features/mediaAssistant/mediaAssistantTypes';
import {targetFromCandidates} from '@/features/mediaAssistant/mediaTask';
import {useWorkOverview} from '@/features/operations/useWorkOverview';
import {workAction,workNextStep} from '@/features/operations/workGuidance';
import {apiClient} from '@/lib/api-client';
import {endpoints} from '@/lib/api-endpoints';
import styles from './nia.module.css';

export function NiaWorkdesk({context,permissions,onLookup,onUpdate,onAsk}:{context:{resource?:string;id?:string};permissions:string[];onLookup:()=>void;onUpdate:()=>void;onAsk:(question:string)=>void}){
  const{data,loading,error}=useWorkOverview();
  const[batch,setBatch]=useState<{id:string;detail:MediaBatchDetail}|null>(null),[batchError,setBatchError]=useState(false);
  const canMedia=['file.read','product_group.read','product_variant.read'].every(code=>permissions.includes(code));
  const canUpdate=permissions.some(code=>['product_group.update','product_variant.update','contact_note.create','quote_note.create','contact.assign','quote.assign','contact.update_status','quote.update_status'].includes(code));
  const contextEditable=Boolean(context.id&&(context.resource==='product'?permissions.includes('product_group.update'):context.resource==='variant'?permissions.includes('product_variant.update'):['contact','quote'].includes(context.resource??'')&&[`${context.resource}_note.create`,`${context.resource}.assign`,`${context.resource}.update_status`].some(code=>permissions.includes(code))));
  useEffect(()=>{
    let active=true,generation=0;setBatch(null);setBatchError(false);
    if(context.resource!=='media'||!context.id||!canMedia)return;
    const id=context.id;
    async function load(){const current=++generation;try{const detail=await apiClient.get<MediaBatchDetail>(`${endpoints.songThanh.mediaBatches}/${id}`);if(active&&current===generation){setBatch({id,detail});setBatchError(false);}}catch{if(active&&current===generation){setBatch(null);setBatchError(true);}}}
    const refresh=(event:Event)=>{if(event.type==='focus'||(event as CustomEvent<string>).detail===id)void load();};
    void load();window.addEventListener(MEDIA_BATCH_UPDATED_EVENT,refresh);window.addEventListener('focus',refresh);
    return()=>{active=false;window.removeEventListener(MEDIA_BATCH_UPDATED_EVENT,refresh);window.removeEventListener('focus',refresh);};
  },[context.resource,context.id,canMedia]);
  const currentBatch=batch&&batch.id===context.id?batch.detail:null;
  const unresolved=currentBatch?.items.filter(item=>['pending','suggested','unmatched','failed'].includes(item.status))??[];
  const ready=unresolved.filter(item=>item.status==='suggested'&&targetFromCandidates(item,'')).length;
  const contextLabels:Record<string,string>={product:'sản phẩm',variant:'biến thể sản phẩm',quote:'yêu cầu báo giá',contact:'yêu cầu liên hệ',customer:'khách hàng',import:'lô nhập Excel',file:'tệp',content:'bài viết',media:'lượt ảnh và tài liệu'};
  return <div className={styles.workdesk} aria-label="Bàn làm việc của NIA">
    <div className={styles.deskIntro}><AssistantMascot state="idle" size={76} label="Robot Songbot, trợ lý NIA"/><div><span>TRỢ LÝ SONG THÀNH</span><h2>Cùng NIA giải quyết công việc</h2><p>{context.id?`Đang hỗ trợ ${contextLabels[context.resource??'']??'nội dung'} bạn đang mở.`:'Chọn việc cần làm. NIA giúp tìm thông tin và chuẩn bị thay đổi để bạn kiểm tra.'}</p></div></div>
    {context.resource==='media'&&context.id&&canMedia&&<section className={styles.deskContext} aria-label="Lượt ảnh đang mở"><h3>Lượt ảnh đang mở</h3>{currentBatch?<><div className={styles.deskBatchStats}><span><strong>{ready}</strong>Đã nhận ra sản phẩm</span><span><strong>{unresolved.length-ready}</strong>Cần kiểm tra</span></div><Link href={`/media?batch_id=${encodeURIComponent(context.id)}`}>Kiểm tra và gán cả lượt<ArrowRight size={16}/></Link><button type="button" onClick={()=>onAsk('Xem lượt tệp đang mở, chỉ ra các tệp chưa xác định được sản phẩm và việc tôi cần làm tiếp theo.')}>Nhờ NIA xem các tệp còn vướng</button></>:batchError?<p role="alert">Chưa đọc được lượt ảnh. <Link href={`/media?batch_id=${encodeURIComponent(context.id)}`}>Mở lại lượt ảnh</Link></p>:<p role="status">Đang xem lượt ảnh…</p>}</section>}
    <div className={styles.deskActions} aria-label="Chọn việc cùng NIA">
      <button type="button" onClick={onLookup}><Search size={20}/><span><strong>Tìm thông tin</strong><small>Sản phẩm, khách hàng và yêu cầu</small></span><ArrowRight size={16}/></button>
      {canUpdate&&<button type="button" onClick={onUpdate}><Pencil size={20}/><span><strong>{contextEditable?'Sửa nội dung đang mở':'Chỉnh sửa nội dung'}</strong><small>Sửa sản phẩm, ghi chú hoặc trạng thái yêu cầu</small></span><ArrowRight size={16}/></button>}
      {canMedia&&<Link href={context.resource==='media'&&context.id?`/media?batch_id=${encodeURIComponent(context.id)}`:'/media'}><FileImage size={20}/><span><strong>Đưa ảnh vào sản phẩm</strong><small>Kéo cả thư mục, kiểm tra rồi gán chung</small></span><ArrowRight size={16}/></Link>}
    </div>
    <section className={styles.deskWork} aria-label="Công việc cần tiếp tục"><header><h3>Cần tiếp tục</h3><Link href="/work?view=mine">Việc của tôi{data?` · ${data.counts.mine}`:''}<ArrowRight size={14}/></Link></header>
      {loading&&!data&&<p role="status">Đang xem công việc…</p>}{Boolean(error)&&<p role="alert">Chưa tải được công việc. <Link href="/work">Mở danh sách công việc</Link></p>}
      {data?.attention.slice(0,3).map(item=><article key={item.source_module+item.source_record_id}><h4>{item.title}</h4><p>{item.blocker_reason||workNextStep(item.source_module)}</p><Link href={item.route}>{workAction(item.source_module,item.blocker_reason)}<ArrowRight size={15}/></Link></article>)}
      {data&&!data.attention.length&&<p>Không có việc cần chú ý. Bạn có thể bắt đầu từ các thao tác phía trên.</p>}
    </section>
  </div>;
}

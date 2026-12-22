'use client';
import Link from 'next/link';
import {useEffect,useState} from 'react';
import {ArrowRight,Search,Pencil,FileImage} from '@/components/icons';
import {AssistantMascot} from '@/features/mediaAssistant/AssistantMascot';
import {MEDIA_BATCH_UPDATED_EVENT,type MediaBatchDetail} from '@/features/mediaAssistant/mediaAssistantTypes';
import {mediaBatchLabel} from '@/features/mediaAssistant/mediaBatchLabel';
import {targetFromCandidates} from '@/features/mediaAssistant/mediaTask';
import {useWorkOverview} from '@/features/operations/useWorkOverview';
import {workAction,workNextStep} from '@/features/operations/workGuidance';
import {formatDate} from '@/lib/formatters';
import {apiClient} from '@/lib/api-client';
import {endpoints} from '@/lib/api-endpoints';
import styles from './nia.module.css';
import {editableNiaResources} from './niaCapabilities';
import {hasPermission, MEDIA_READ_PERMISSIONS} from '@/lib/permissions';

export function NiaWorkdesk({context,workTitle,permissions,onLookup,onUpdate,onReviewBatch,onNavigate}:{workTitle?:string;context:{resource?:string;id?:string};permissions:string[];onLookup:()=>void;onUpdate:()=>void;onReviewBatch:(batch:MediaBatchDetail['batch'])=>void;onNavigate?:()=>void}){
  const{data,loading,error}=useWorkOverview();
  const[batch,setBatch]=useState<{id:string;detail:MediaBatchDetail}|null>(null),[batchError,setBatchError]=useState(false);
  const canMedia=hasPermission(permissions, MEDIA_READ_PERMISSIONS);
  const editable=editableNiaResources(permissions),canUpdate=editable.length>0;
  const contextEditable=Boolean(context.id&&editable.some(resource=>resource===context.resource));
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
    <div className={styles.deskIntro}><AssistantMascot state="idle" size={76} label="Robot Songbot, trợ lý NIA"/><div><span>TRỢ LÝ SONG THANH</span><h2>NIA có thể giúp gì?</h2><p>{workTitle ? `Đang hỗ trợ “${workTitle}”.` : context.id?`Đang hỗ trợ ${contextLabels[context.resource??'']??'nội dung'} bạn đang mở.`:'Chọn một việc hoặc nhắn yêu cầu cho NIA.'}</p></div></div>
    {context.resource==='media'&&context.id&&canMedia&&<section className={styles.deskContext} aria-label="Lượt ảnh đang mở"><h3>{currentBatch ? mediaBatchLabel(currentBatch.batch) : 'Lượt ảnh đang mở'}</h3>{currentBatch?<>{unresolved.length ? <div className={styles.deskBatchStats}><span><strong>{ready}</strong>Đã nhận ra sản phẩm</span><span><strong>{unresolved.length-ready}</strong>Cần kiểm tra</span></div> : <p>Đã xử lý {currentBatch.items.length} tệp.</p>}<Link href={`/media?batch_id=${encodeURIComponent(context.id)}`}>{unresolved.length ? 'Kiểm tra và gán cả lượt' : 'Xem kết quả từng tệp'}<ArrowRight size={16}/></Link><button type="button" onClick={()=>onReviewBatch(currentBatch.batch)}>{unresolved.length ? 'Nhờ NIA xem các tệp còn vướng' : 'Nhờ NIA tổng kết lượt này'}</button></>:batchError?<p role="alert">Chưa đọc được lượt ảnh. <Link href={`/media?batch_id=${encodeURIComponent(context.id)}`}>Mở lại lượt ảnh</Link></p>:<p role="status">Đang xem lượt ảnh…</p>}</section>}
    <div className={styles.deskActions} aria-label="Chọn việc cùng NIA">
      <button type="button" onClick={onLookup}><Search size={20}/><span><strong>Tìm thông tin</strong><small>Sản phẩm, khách hàng và yêu cầu</small></span><ArrowRight size={16}/></button>
      {canUpdate&&<button type="button" onClick={onUpdate}><Pencil size={20}/><span><strong>{contextEditable && !workTitle ? 'Sửa nội dung đang mở' : 'Chỉnh sửa nội dung'}</strong><small>{contextEditable && workTitle ? workTitle : 'Sản phẩm, trang nội dung và yêu cầu'}</small></span><ArrowRight size={16}/></button>}
      {canMedia&&<Link onClick={onNavigate} href={context.resource==='media'&&context.id?`/media?batch_id=${encodeURIComponent(context.id)}`:'/media'}><FileImage size={20}/><span><strong>Gán ảnh và tài liệu</strong><small>Chọn tệp, kiểm tra sản phẩm rồi lưu</small></span><ArrowRight size={16}/></Link>}
    </div>
    <section className={styles.deskWork} aria-label="Công việc cần tiếp tục"><header><h3>Cần tiếp tục</h3><Link href="/work?view=mine">Việc của tôi{data?` · ${data.counts.mine}`:''}<ArrowRight size={14}/></Link></header>
      {loading&&!data&&<p role="status">Đang xem công việc…</p>}{Boolean(error)&&<p role="alert">Chưa tải được công việc. <Link href="/work">Mở danh sách công việc</Link></p>}
      {data?.attention.slice(0,3).map(item=><article key={item.source_module+item.source_record_id}><h4>{item.title}</h4><p>{item.blocker_reason || (item.is_appointment ? 'Hẹn khách · ' + formatDate(item.due_at) : workNextStep(item.source_module))}</p><Link href={item.route}>{item.is_appointment && !item.blocker_reason ? 'Mở lịch hẹn' : workAction(item.source_module,item.blocker_reason)}<ArrowRight size={15}/></Link></article>)}
      {data&&!data.attention.length&&<p>Không có việc cần chú ý. Bạn có thể bắt đầu từ các thao tác phía trên.</p>}
    </section>
  </div>;
}

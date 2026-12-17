'use client';

import Link from 'next/link';
import {useEffect,useId,useRef,useState} from 'react';
import {Modal} from '@/components/ui/Modal';
import {apiClient} from '@/lib/api-client';
import {NiaRecordPicker} from './NiaRecordPicker';
import {editableNiaResources,readableNiaResources} from './niaCapabilities';
import {recordLabel,resources,statusLabel,type NiaRecord,type NiaResource} from './niaPresentation';
import type {NiaContext} from './nia.types';
import styles from './nia.module.css';

export type NiaActionTarget={resource:string;record:NiaRecord};
type CurrentRecord={resource:string;id:string;label:string;description:string;status:string};

export function NiaTaskPanel({mode,onClose,permissions,busy,error,target,onAsk}:{
  mode:'lookup'|'update';onClose:()=>void;permissions:string[];busy:boolean;error:string;target:NiaActionTarget|null;
  onAsk:(question:string,context:NiaContext)=>Promise<boolean>;
}){
  const id=useId(),requestInput=useRef<HTMLTextAreaElement>(null);
  const available=mode==='update'?editableNiaResources(permissions):readableNiaResources(permissions);
  const initial=target&&available.includes(target.resource as NiaResource)?target:null;
  const [resource,setResource]=useState<NiaResource|'all'>(()=>(initial?.resource as NiaResource|undefined)??(mode==='lookup'?'all':available[0]??'product'));
  const [record,setRecord]=useState<NiaRecord|null>(mode==='update'?initial?.record??null:null);
  const [request,setRequest]=useState(''),[current,setCurrent]=useState<CurrentRecord|null>(null);
  const [reading,setReading]=useState(false),[readError,setReadError]=useState(false),[retry,setRetry]=useState(0),[validation,setValidation]=useState('');
  const allowed=resource==='all'?mode==='lookup'&&permissions.includes('ai.use'):available.includes(resource);
  useEffect(()=>{
    setCurrent(null);setReadError(false);
    if(mode!=='update'||!record||resource==='all'||!allowed){setReading(false);return;}
    let active=true;setReading(true);
    void apiClient.get<Record<string,unknown>>(`${resources[resource].endpoint}/${record.id}`).then(data=>{
      if(!active)return;
      const row=['product_group','product_variant','page_content','contact','quote'].map(key=>data[key]).find((value):value is Record<string,unknown>=>Boolean(value&&typeof value==='object'&&!Array.isArray(value)))??data;
      setCurrent({resource,id:record.id,label:recordLabel(row),description:String(row.short_description??row.excerpt??row.subject??row.message??''),status:row.publish_status==='published'?'Đang hiển thị trên website':row.review_status?statusLabel(row.review_status):row.status?statusLabel(row.status):''});
    }).catch(()=>{if(active)setReadError(true);}).finally(()=>{if(active)setReading(false);});
    return()=>{active=false;};
  },[mode,record?.id,resource,allowed,retry]);
  useEffect(()=>{if(record&&current)requestInput.current?.focus({preventScroll:true});},[record?.id,current]);
  const selected=allowed&&current?.id===record?.id&&current?.resource===resource?current:null;
  async function submit(event:React.FormEvent){
    event.preventDefault();
    if(busy||!allowed||reading||readError||mode==='update'&&(!record||!selected))return;
    if(!request.trim()){setValidation(mode==='update'?'Nói rõ phần bạn muốn NIA sửa.':'Nhập thông tin bạn cần tìm.');requestInput.current?.focus();return;}
    const name=selected?.label??record?.label;
    const question=mode==='update'?`${resources[resource as NiaResource].label} “${name}”: ${request.trim()}`:resource==='all'?`Tìm thông tin: ${request.trim()}`:`Tìm thông tin ${resources[resource].label.toLowerCase()}: ${request.trim()}`;
    const context:NiaContext=mode==='lookup'?{...(resource==='all'?{}:{resource}),read_only:true}:{resource,id:record!.id};
    await onAsk(question,context);
  }
  const placeholder=mode==='lookup'?'Ví dụ: Đèn MPE mã LCP-80T có thông số gì?':resource==='content'?'Ví dụ: Rút gọn đoạn giới thiệu, giữ nguyên các phần còn lại.':resource==='variant'?'Ví dụ: Kiểm tra và sửa đơn vị thông số bị sai.':'Ví dụ: Viết lại mô tả ngắn gọn hơn từ thông tin đang có.';
  return <Modal open title={mode==='update'?'Chỉnh sửa nội dung':'Tìm thông tin'} onClose={onClose} closeDisabled={busy} panelClassName="max-w-2xl" bodyClassName={styles.taskBody}>
    <form onSubmit={submit} noValidate className={styles.taskForm}>
      <label htmlFor={`${id}-resource`}>{mode==='update'?'Bạn muốn sửa mục nào?':'Tìm trong'}</label>
      <select id={`${id}-resource`} value={resource} disabled={busy} onChange={event=>{setResource(event.target.value as NiaResource|'all');setRecord(null);setRequest('');setValidation('');}}>
        {mode==='lookup'&&<option value="all">Toàn bộ dữ liệu được phép xem</option>}
        {available.map(item=><option key={item} value={item}>{resources[item].label}</option>)}
      </select>
      {mode==='update'&&!available.length&&<p role="status">Bạn chưa có quyền cập nhật nội dung.</p>}
      {mode==='update'&&allowed&&resource!=='all'&&<NiaRecordPicker key={resource} resource={resource} value={record?{...record,label:selected?.label??record.label}:null} onChange={setRecord} disabled={busy}/>}
      {mode==='update'&&allowed&&record&&<section className={styles.taskCurrent} aria-label="Nội dung hiện tại">
        {reading?<p role="status">Đang đọc nội dung hiện tại…</p>:readError?<p role="alert">Chưa đọc được nội dung. <button type="button" onClick={()=>setRetry(value=>value+1)}>Thử lại</button></p>:selected&&<><strong>{selected.status||'Nội dung hiện tại'}</strong>{selected.description&&<p>{selected.description.length>280?`${selected.description.slice(0,280)}…`:selected.description}</p>}</>}
        {resource!=='all'&&<Link href={`${resources[resource].endpoint.replace('/song-thanh','')}/${record.id}`}>Mở hồ sơ</Link>}
      </section>}
      <label htmlFor={`${id}-request`}>{mode==='update'?'Bạn muốn thay đổi gì?':'Bạn cần thông tin gì?'}</label>
      <textarea ref={requestInput} id={`${id}-request`} rows={4} maxLength={3000} value={request} disabled={busy||!allowed} placeholder={placeholder} aria-invalid={Boolean(validation)} aria-describedby={validation?`${id}-error`:undefined} onChange={event=>{setRequest(event.target.value);setValidation('');}}/>
      {validation&&<p id={`${id}-error`} role="alert" className={styles.error}>{validation}</p>}
      {error&&<p role="alert" className={styles.error}>{error}</p>}
      <div className={styles.taskFooter}><button type="button" disabled={busy} onClick={onClose}>Đóng</button><button type="submit" className={styles.primary} disabled={busy||!allowed||!request.trim()||mode==='update'&&(!selected||reading||readError)}>{busy?'Đang gửi…':mode==='update'?'Nhờ NIA chỉnh sửa':'Nhờ NIA tìm'}</button></div>
    </form>
  </Modal>;
}

'use client';

import Link from 'next/link';
import type {NiaEvidence} from './nia.types';
import styles from './nia.module.css';
import {mediaBatchLabel} from '@/features/mediaAssistant/mediaBatchLabel';

type Row=Record<string,unknown>;
const object=(value:unknown):value is Row=>Boolean(value)&&typeof value==='object'&&!Array.isArray(value);
const uuid=(value:unknown):value is string=>typeof value==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);

// Only render authorized source payloads supplied by NiaConversation. The UI
// describes observed state; a listed file is not a claim of an active write.
export function NiaMediaWorkState({sources}:{sources:NiaEvidence[]}) {
  const batches=new Map<string,{batch:Row;counts:Row;items:Map<string,Row>;missing:Row[];readAt:string}>();
  for(const source of sources){
    const data=source.data;
    if(source.tool_name!=='media_batch'||!object(data)||!object(data.batch)||!uuid(data.batch.id))continue;
    const existing=batches.get(data.batch.id);
    const items=existing?.items??new Map<string,Row>();
    if(Array.isArray(data.items))for(const item of data.items.filter(object))if(uuid(item.id)&&typeof item.original_filename==='string')items.set(item.id,item);
    batches.set(data.batch.id,{batch:data.batch,counts:object(data.counts)?data.counts:{},items,missing:[],readAt:source.read_at});
  }
  for(const source of sources){
    if(source.tool_name!=='media_apply_matches'||!object(source.data)||typeof source.data.batch_id!=='string')continue;
    const batch=batches.get(source.data.batch_id);
    if(batch&&Array.isArray(source.data.missing_examples))batch.missing=source.data.missing_examples.filter(object);
  }
  if(!batches.size)return null;
  return <div className={styles.mediaWorkStates}>{Array.from(batches,([id,state])=>{
    const remaining=Array.from(state.items.values()).filter(item=>!['applied','skipped'].includes(String(item.status)));
    const label=mediaBatchLabel({id,batch_name:typeof state.batch.batch_name==='string'?state.batch.batch_name:null,created_at:String(state.batch.created_at??''),status:String(state.batch.status??''),import_batch_id:null});
    const number=(key:string)=>typeof state.counts[key]==='number'?state.counts[key] as number:null;
    return <section key={id} className={styles.mediaWorkState} aria-label={`Tiến độ tệp: ${label}`}>
      <header><strong>{label}</strong><span>{number('unfinished')??remaining.length} tệp còn cần xử lý{number('applied')!==null?` · ${number('applied')} đã gán`:''}</span></header>
      {remaining.length>0&&<><p className={styles.meta}>Các tệp NIA đã đọc, chưa hoàn tất:</p><ul>{remaining.slice(0,4).map(item=>{
        const missing=state.missing.find(row=>row.filename===item.original_filename);
        const candidates=Array.isArray(item.candidates)?item.candidates.filter(object):[];
        const reason=typeof item.error_message==='string'&&item.error_message?item.error_message:typeof missing?.reason==='string'?missing.reason:candidates.length>1?'Có nhiều sản phẩm khớp. Cần chọn đúng nơi nhận.':candidates.length===1?`Gợi ý: ${String(candidates[0].variant_name??candidates[0].product_group_name??'sản phẩm')}. Chưa lưu vào sản phẩm.`:'Chưa xác định được sản phẩm nhận. Cần mã hãng hoặc chọn sản phẩm có sẵn.';
        return <li key={String(item.id)}><Link href={`/media?batch_id=${id}&item_id=${String(item.id)}`}>{String(item.original_filename)}</Link><span>{reason}</span></li>;
      })}</ul></>}
      {number('unfinished')===0&&<p className={styles.meta}>Không còn tệp chưa gán trong đợt. Các bản sửa chờ duyệt được kiểm tra tại sản phẩm.</p>}
      {typeof state.counts.unfinished==='number'&&state.counts.unfinished>remaining.length&&<p className={styles.meta}>Danh sách nguồn hiện có {remaining.length}/{state.counts.unfinished} tệp còn lại.</p>}
      <Link className={styles.mediaWorkLink} href={`/media?batch_id=${id}`}>{remaining.length>4?'Xem tất cả tệp và chọn sản phẩm':'Mở đợt để kiểm tra và chọn sản phẩm'} →</Link>
    </section>;
  })}</div>;
}

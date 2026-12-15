'use client';
import Link from 'next/link';
import {niaActivityLabel} from './NiaProgress';
import type {NiaWorkflow} from './nia.types';
import styles from './nia.module.css';

type Row=Record<string,unknown>;
const object=(value:unknown):value is Row=>Boolean(value)&&typeof value==='object'&&!Array.isArray(value);
const uuid=(value:unknown):value is string=>typeof value==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
export function NiaCurrentActivity({flow,permissions}:{flow:NiaWorkflow;permissions:string[]}) {
  const sources=flow.evidence.filter(source=>source.required_permissions.every(code=>permissions.includes(code)));
  const media=sources.filter(source=>source.tool_name==='media_batch'&&object(source.data)).at(-1)?.data;
  const batch=object(media)&&object(media.batch)?media.batch:null;
  const files=object(media)&&Array.isArray(media.items)?media.items.filter(object).filter(item=>!['applied','skipped'].includes(String(item.status))):[];
  return <div className={styles.currentActivity} aria-label="Tiến độ hiện tại" role="status">
    <strong>{niaActivityLabel(flow)}</strong>
    {files.length>0&&<p>Tệp còn cần xử lý: {files.slice(0,2).map((file,index)=><span key={String(file.id)}>{index>0?', ':''}{batch&&uuid(batch.id)&&uuid(file.id)?<Link href={`/media?batch_id=${batch.id}&item_id=${file.id}`}>{String(file.original_filename)}</Link>:String(file.original_filename)}</span>)}{files.length>2?` và ${files.length-2} tệp đã đọc khác`:''}.</p>}
  </div>;
}

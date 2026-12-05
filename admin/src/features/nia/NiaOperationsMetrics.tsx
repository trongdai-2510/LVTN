'use client';
import Link from 'next/link';
import {sourceLabels,type WorkSource} from '@/features/operations/operations.types';

type Row=Record<string,unknown>;
const record=(value:unknown):value is Row=>Boolean(value&&typeof value==='object'&&!Array.isArray(value));
const states=[['work_pending','Chờ xử lý'],['in_progress','Đang xử lý'],['blocked','Bị chặn'],['done','Đã kết thúc']]as const;
const count=(row:Row,key:string)=>typeof row[key]==='number'?new Intl.NumberFormat('vi-VN').format(row[key]):'Chưa có';

export function NiaOperationsMetrics({data}:{data:unknown}){
  if(!record(data)||!record(data.counts)||!record(data.filters)||!Array.isArray(data.by_source))return null;
  const counts=data.counts,filters=data.filters;
  const source=typeof filters.source==='string'&&Object.hasOwn(sourceLabels,filters.source)?filters.source as WorkSource:undefined;
  const query=new URLSearchParams({view:'all',deleted_scope:typeof filters.deleted_scope==='string'?filters.deleted_scope:'active'});if(source)query.set('source',source);
  return <section aria-label="Số liệu vận hành từ backend" className="my-3 min-w-0 space-y-3 rounded-md border border-border bg-panel p-3 text-sm">
    <div><h4 className="font-semibold">Công việc vận hành · {count(counts,'total')} trong phạm vi</h4><p className="mt-1 text-xs leading-5 text-muted-foreground">Mọi ngày tạo · {source?sourceLabels[source]:'Các phân hệ được phép'} · {filters.deleted_scope==='all'?'Gồm bản lưu trữ':filters.deleted_scope==='deleted'?'Chỉ bản lưu trữ':'Chưa lưu trữ'}</p></div>
    <dl className="grid grid-cols-2 gap-3">{states.map(([key,label])=><div key={key}><dt className="text-xs text-muted-foreground">{label}</dt><dd className="mt-1 text-lg font-semibold tabular-nums">{count(counts,key)}</dd></div>)}</dl>
    <p className="rounded-md bg-muted p-3 text-xs leading-5">{count(counts,'overdue')} quá hạn · {count(counts,'due_soon')} đến hạn trong 24 giờ · {count(counts,'without_deadline')} đang mở chưa có thời hạn hiện hành. Chỉ tính công việc đang mở, không bị chặn và deadline đúng phiên bản.</p>
    <ul className="divide-y divide-border">{data.by_source.filter(record).map(row=>typeof row.source_module==='string'&&Object.hasOwn(sourceLabels,row.source_module)?<li key={row.source_module} className="space-y-2 py-3"><p className="font-medium">{sourceLabels[row.source_module as WorkSource]} · {count(row,'total')} công việc</p><dl className="grid grid-cols-2 gap-2">{states.map(([key,label])=><div key={key}><dt className="text-xs text-muted-foreground">{label}</dt><dd className="font-medium tabular-nums">{count(row,key)}</dd></div>)}</dl></li>:null)}</ul>
    <p className="text-xs leading-5 text-muted-foreground">Snapshot hiện tại theo cùng quyền và trách nhiệm với Công việc. Mỗi bản ghi đếm một lần; bốn trạng thái không trùng. Không suy thành doanh thu, xu hướng hay xếp hạng nhân sự. Mở danh sách để đọc trạng thái mới nhất.</p>
    <Link href={`/work?${query}`} className="inline-flex min-h-11 items-center font-medium text-primary underline">Mở công việc trong phạm vi này</Link>
  </section>;
}

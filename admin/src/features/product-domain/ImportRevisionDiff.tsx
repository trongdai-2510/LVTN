'use client';

import Link from 'next/link';
import {useAuthState} from '@/features/auth/useAuthState';

type RecordValue=Record<string,unknown>;
function record(value:unknown):RecordValue{return value&&typeof value==='object'&&!Array.isArray(value)?value as RecordValue:{};}
function rows(value:unknown):RecordValue[]{return Array.isArray(value)?value.map(record):[];}
function text(value:unknown){return value==null||value===''?'Chưa có':String(value);}
function price(row:RecordValue){return row.public_price_mode==='public_price'&&row.public_price_amount!=null?`${Number(row.public_price_amount).toLocaleString('vi-VN')} ₫`:'Liên hệ báo giá';}
const labels:Record<string,string>={name:'Tên sản phẩm',category_id:'Danh mục',brand_id:'Thương hiệu',short_description:'Mô tả ngắn',variant_name:'Tên biến thể'};
interface Change{label:string;before:unknown;after:unknown;}

/** Only selected, closed import commands are displayed. Internal SKU and full
 * database snapshots never become generic object/JSON output in the UI. */
export function ImportRevisionDiff({patch,base}:{patch:unknown;base:RecordValue}){
  const auth=useAuthState(),edit=record(patch),group=record(base.group),sources=rows(base.variants);
  const groupChanges=Object.entries(record(edit.values)).filter(([key])=>key in labels).map(([key,value])=>({label:labels[key],before:group[key],after:value}));
  return <section aria-label="Đối chiếu các trường import" className="my-4 min-w-0 space-y-5 text-sm">
    <div className="flex min-w-0 flex-wrap items-start justify-between gap-3">
      <div className="min-w-0"><h3 className="font-semibold">Các trường đã chọn từ Excel</h3><p className="mt-1 text-muted-foreground">Duyệt một lần cho toàn bộ thay đổi bên dưới. Những trường không chọn được giữ nguyên.</p></div>
      {auth.permissions.includes('import.read')&&typeof edit.source_batch_id==='string'&&<Link className="shrink-0 font-medium text-primary underline underline-offset-4" href={`/import/${encodeURIComponent(edit.source_batch_id)}`}>Xem lô nhập nguồn</Link>}
    </div>
    {groupChanges.length>0&&<div className="min-w-0"><h4 className="mb-2 font-medium [overflow-wrap:anywhere]">Thông tin chung · {text(group.name)}</h4><Changes changes={groupChanges}/></div>}
    {rows(edit.variants).map(variant=>{
      const source=sources.find(row=>record(row.variant).id===variant.variant_id),before=record(source?.variant),attributes=rows(source?.rows),values=record(variant.values);
      const changes:Change[]=Object.entries(values).filter(([key])=>key==='variant_name').map(([key,value])=>({label:labels[key],before:before[key],after:value}));
      if('public_price_mode'in values)changes.push({label:'Giá công khai',before:price(before),after:price(values)});
      changes.push(...rows(variant.attributes).map(attribute=>({label:text(attribute.attribute_name),before:attributes.find(row=>row.id===attribute.record_id)?.attribute_value,after:attribute.attribute_value})));
      return <div key={String(variant.variant_id)} className="min-w-0"><h4 className="mb-2 font-medium [overflow-wrap:anywhere]">Model hãng · {text(before.model_code||before.variant_name)}</h4><Changes changes={changes}/></div>;
    })}
  </section>;
}
function Changes({changes}:{changes:Change[]}){
  return <dl className="divide-y divide-border border-y border-border">{changes.map((change,index)=><div key={`${change.label}:${index}`} className="grid min-w-0 gap-3 py-3 lg:grid-cols-[minmax(8rem,1fr)_minmax(0,3fr)]">
    <dt className="font-medium [overflow-wrap:anywhere]">{change.label}</dt>
    <dd className="grid min-w-0 gap-3 sm:grid-cols-2"><div className="min-w-0"><p className="mb-1 text-xs text-muted-foreground">Bản công bố lúc gửi</p><p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{text(change.before)}</p></div><div className="min-w-0 border-l-2 border-primary/30 pl-3"><p className="mb-1 text-xs text-muted-foreground">Thay đổi đề xuất</p><p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{text(change.after)}</p></div></dd>
  </div>)}</dl>;
}

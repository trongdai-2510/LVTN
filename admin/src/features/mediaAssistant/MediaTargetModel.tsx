'use client';

import {useEffect,useRef,useState} from 'react';
import {apiClient} from '@/lib/api-client';
import {endpoints} from '@/lib/api-endpoints';

type Model={id:string;product_group_id:string;model_code:string|null;variant_name:string};
export function MediaTargetModel({groupId,variantId,busy,onChange}:{groupId:string;variantId:string|null;busy:boolean;onChange:(id:string|null,label:string)=>void}) {
  const [open,setOpen]=useState(false),[query,setQuery]=useState('');
  const [models,setModels]=useState<Model[]>([]),[loading,setLoading]=useState(false),[error,setError]=useState(''),[retry,setRetry]=useState(0);
  const generation=useRef(0);
  useEffect(()=>{
    if(!open)return;
    const version=++generation.current;
    setModels([]);setLoading(true);setError('');
    const timer=setTimeout(()=>void apiClient.get<{items:Model[]}>(`${endpoints.songThanh.productVariants}?${new URLSearchParams({product_group_id:groupId,q:query.trim(),deleted_scope:'active',page_size:'20'})}`)
      .then(data=>{if(version===generation.current)setModels(data.items.filter(model=>model.product_group_id===groupId));})
      .catch(()=>{if(version===generation.current)setError('Chưa tải được model. Thử lại trước khi chọn.');})
      .finally(()=>{if(version===generation.current)setLoading(false);}),200);
    return()=>{clearTimeout(timer);generation.current++;};
  },[open,query,groupId,retry]);
  return <div className="space-y-2 text-sm">
    <p className="text-xs text-muted-foreground">{variantId?'Áp dụng riêng cho model đã chọn':'Áp dụng cho sản phẩm, không giới hạn model'}</p>
    <button type="button" disabled={busy} onClick={()=>setOpen(value=>!value)} aria-expanded={open} className="min-h-11 font-medium text-primary">{open?'Đóng danh sách model':variantId?'Đổi model':'Chọn model cụ thể'}</button>
    {open&&<div className="space-y-2 rounded-lg border border-border p-3">
      <button type="button" disabled={busy||loading||Boolean(error)} onClick={()=>{onChange(null,'');setOpen(false);}} className="min-h-11 w-full text-left font-medium text-primary">Dùng chung cho sản phẩm</button>
      <input type="search" aria-label="Tìm model trong sản phẩm" placeholder="Tìm mã hoặc tên model…" disabled={busy} value={query} onChange={event=>setQuery(event.target.value)} className="min-h-11 w-full rounded border border-border bg-panel px-3"/>
      {loading&&<p role="status">Đang tải model…</p>}
      {error&&<p role="alert">{error}<button type="button" onClick={()=>setRetry(value=>value+1)} className="ml-2 min-h-11 text-primary underline">Thử lại</button></p>}
      <div className="max-h-60 overflow-auto divide-y divide-border">{models.map(model=><button type="button" key={model.id} disabled={busy||loading} aria-pressed={model.id===variantId} onClick={()=>{onChange(model.id,model.model_code??model.variant_name);setOpen(false);}} className="block min-h-11 w-full py-3 text-left hover:text-primary"><strong className="block">{model.model_code??model.variant_name}</strong>{model.model_code&&<span className="text-xs text-muted-foreground">{model.variant_name}</span>}</button>)}</div>
      {!loading&&!error&&!models.length&&<p className="text-xs text-muted-foreground">{query?'Không tìm thấy model theo tên này. Thử mã khác.':'Sản phẩm chưa có model riêng. Có thể gán tệp trực tiếp vào sản phẩm.'}</p>}
    </div>}
  </div>;
}

'use client';
import {useEffect,useState} from 'react';
import {Card} from '@/components/ui/Card';
import {Button} from '@/components/ui/Button';
import {ApiClientError,apiClient} from '@/lib/api-client';
import {FileReferencePicker} from '@/components/form/ReferencePickers';

type Change={id:string;status:string;author:string;created_at:string;reason:string|null;patch:Record<string,unknown>;before_data:Record<string,unknown>};
const labels:Record<string,string>={title:'Tiêu đề',slug:'Đường dẫn',excerpt:'Mô tả ngắn',content_html:'Nội dung',featured_image_file_id:'Ảnh đại diện',seo_title:'Tiêu đề SEO',seo_description:'Mô tả SEO',seo_og_image_file_id:'Ảnh chia sẻ',extra_blocks:'Khối nội dung phụ',content_type:'Loại trang',news_category_id:'Chuyên mục',published_at:'Ngày đăng',is_featured:'Bài nổi bật'};
function display(value:unknown,field:string){
  if(value==null||value==='')return 'Chưa có';
  if(field.endsWith('_id'))return 'Đã chọn mục';
  if(typeof value==='object')return 'Nội dung cấu hình đã thay đổi';
  const text=field==='content_html'?new DOMParser().parseFromString(String(value),'text/html').body.textContent??'':String(value);
  return text;
}
function Value({value,field}:{value:unknown;field:string}){
  return field.endsWith('_file_id')&&typeof value==='string'?<FileReferencePicker value={value} readOnly fieldLabel={labels[field]??'Ảnh'} allowedMimePrefix="image/" onChange={()=>{}}/>:<p className="mt-1 max-h-72 overflow-auto whitespace-pre-wrap break-words">{display(value,field)}</p>;
}
export function PageChangesPanel({id,canReview,dirty}:{id:string;canReview:boolean;dirty:boolean}){
  const [items,setItems]=useState<Change[]>([]),[error,setError]=useState(''),[busy,setBusy]=useState(false),[retry,setRetry]=useState(0),[reject,setReject]=useState(''),[reason,setReason]=useState('');
  useEffect(()=>{
    let active=true,generation=0;
    const load=async()=>{const current=++generation;try{const result=await apiClient.get<{items:Change[]}>(`/song-thanh/page-contents/${id}/changes`);if(active&&current===generation){setItems(result.items);setError('');}}catch{if(active&&current===generation)setError('Chưa tải được các thay đổi gửi duyệt.');}};
    void load();window.addEventListener('operations-inbox-changed',load);window.addEventListener('focus',load);
    return()=>{active=false;window.removeEventListener('operations-inbox-changed',load);window.removeEventListener('focus',load);};
  },[id,retry]);
  async function decide(change:Change,decision:'approve'|'reject'){
    if(busy||dirty)return;
    if(decision==='reject'&&!reason.trim()){setError('Nhập lý do từ chối để người gửi chỉnh lại.');return;}
    setBusy(true);setError('');
    try{await apiClient.post(`/song-thanh/page-contents/${id}/changes/${change.id}/review`,{decision,...(decision==='reject'?{reason:reason.trim()}:{})});window.location.reload();}
    catch(err){setError(err instanceof ApiClientError&&err.status<500?err.serverMessage:'Chưa xử lý được thay đổi. Bạn có thể thử lại.');setBusy(false);}
  }
  const pending=items.filter(item=>item.status==='pending_review'),history=items.filter(item=>item.status!=='pending_review');
  if(!items.length&&!error)return null;
  return <Card className="my-4 overflow-hidden" aria-label="Thay đổi gửi duyệt">
    <div className="admin-card-header"><h2 className="font-semibold">Thay đổi gửi duyệt{pending.length?` (${pending.length})`:''}</h2></div>
    <div className="admin-card-body space-y-4 text-sm">
      {pending.length>0&&<p>Nội dung hiện tại được giữ nguyên cho tới khi Super Admin duyệt.</p>}
      {error&&<p role="alert" className="text-red-700">{error} <button type="button" className="underline" onClick={()=>setRetry(value=>value+1)}>Tải lại thay đổi</button></p>}
      {pending.map(change=><section key={change.id} className="space-y-3 border-t border-border pt-3">
        <p className="font-medium">{change.author} · {new Date(change.created_at).toLocaleString('vi-VN')}</p>
        {Object.keys(change.patch).length?<details><summary className="cursor-pointer text-primary">Xem {Object.keys(change.patch).length} phần thay đổi</summary><dl className="mt-3 space-y-3">{Object.entries(change.patch).map(([field,value])=><div key={field}><dt className="font-medium">{labels[field]??'Nội dung trang'}</dt><dd className="mt-1 grid gap-2 sm:grid-cols-2"><div className="rounded border border-border p-3"><strong className="block text-xs text-muted-foreground">Hiện tại</strong><Value value={change.before_data[field]} field={field}/></div><div className="rounded border border-border p-3"><strong className="block text-xs text-muted-foreground">Đề xuất</strong><Value value={value} field={field}/></div></dd></div>)}</dl></details>:<p>Đề nghị duyệt và xuất bản nội dung hiện tại.</p>}
        {canReview&&<>{dirty&&<p>Hoàn tất hoặc bỏ phần đang soạn trước khi duyệt.</p>}<div className="flex flex-wrap gap-2"><Button type="button" disabled={busy||dirty} onClick={()=>void decide(change,'approve')}>Duyệt và xuất bản</Button><Button type="button" variant="secondary" disabled={busy||dirty} onClick={()=>{setReject(change.id);setReason('');}}>Từ chối</Button></div>{reject===change.id&&<div className="space-y-2"><label className="block" htmlFor={`reason-${change.id}`}>Lý do từ chối</label><textarea id={`reason-${change.id}`} className="min-h-24 w-full rounded-md border border-border p-3" value={reason} maxLength={1000} onChange={event=>setReason(event.target.value)}/><Button type="button" variant="secondary" disabled={busy||dirty||!reason.trim()} onClick={()=>void decide(change,'reject')}>Gửi lý do từ chối</Button></div>}</>}
      </section>)}
      {history.length>0&&<details><summary className="cursor-pointer text-muted-foreground">Lịch sử duyệt ({history.length})</summary><ul className="mt-2 space-y-2">{history.map(change=><li key={change.id}>{change.author}: {change.status==='approved'?'Đã duyệt':'Đã từ chối'}{change.reason?` · ${change.reason}`:''}</li>)}</ul></details>}
    </div>
  </Card>;
}

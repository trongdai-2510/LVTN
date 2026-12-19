'use client';
import {Pagination} from '@/components/data-table/Pagination';

import {useEffect,useRef,useState} from 'react';
import {Card} from '@/components/ui/Card';
import {Button} from '@/components/ui/Button';
import {Badge} from '@/components/ui/Badge';
import {Checkbox} from '@/components/ui/Checkbox';
import {Input} from '@/components/ui/Input';
import {FormFeedback} from '@/components/form/FormFeedback';
import {apiClient} from '@/lib/api-client';
import {canonicalDisplay,technicalReason,type ParsedTechnicalSpec} from '@/features/product-domain/technicalSpecTypes';

type Value=string|number|null|{public_price_mode:string;public_price_amount:number|null};
interface Field{key:string;model_code:string|null;target_kind:'group'|'variant';target_name:string;target_external_code:string|null;source_kind:'excel'|'reviewed_staging';label:string;source_header:string|null;before:Value;incoming:Value;after:Value;proposed:Value;state:'changed'|'unchanged'|'blank'|'locked'|'conflicted';reason:string;normalized:ParsedTechnicalSpec|{status:'raw';verified:false};match?:{method:'manufacturer_model'|'external_code'|'reviewed_link';source_file:string;source_row:number|null;source_rows?:number[]};}
interface Preview{id:string;version:number;status:'preview'|'reviewed'|'applied';expires_at:string;selected_keys:string[];fields:Field[];pagination:{page:number;page_size:number;total:number};summary:{total:number;changed:number;selected:number};}
export interface ReviewedImportFields{preview_id:string;expected_version:number;}
function value(item:Value){if(item==null||item==='')return 'Chưa có';if(typeof item==='object')return item.public_price_mode==='public_price'&&item.public_price_amount!=null?`${item.public_price_amount.toLocaleString('vi-VN')} ₫`:'Liên hệ báo giá';return String(item);}
const states={changed:'Có thay đổi',unchanged:'Không đổi',blank:'Nguồn để trống',locked:'Giữ nguyên',conflicted:'Cần xử lý nguồn'};

export function ImportFieldReview({base,canReview,disabled,acquire,release,onReady}:{base:string;canReview:boolean;disabled:boolean;acquire:()=>boolean;release:()=>void;onReady:(input:ReviewedImportFields|null)=>void}){
  const [preview,setPreview]=useState<Preview|null>(null),[selected,setSelected]=useState<string[]>([]),[busy,setBusy]=useState(false),[reading,setReading]=useState(false),[error,setError]=useState<unknown>(null),[query,setQuery]=useState(''),[filter,setFilter]=useState('');
  const requestKey=useRef<string|null>(null),readVersion=useRef(0);
  const dirty=Boolean(preview&&JSON.stringify([...selected].sort())!==JSON.stringify([...preview.selected_keys].sort()));
  useEffect(()=>{onReady(preview?.status==='reviewed'&&!dirty?{preview_id:preview.id,expected_version:preview.version}:null);},[preview,dirty,onReady]);
  useEffect(()=>()=>{readVersion.current++;},[]);
  async function mutate(work:()=>Promise<void>){if(busy||!acquire())return;setBusy(true);setError(null);readVersion.current++;try{await work();}catch(cause){setError(cause);}finally{setBusy(false);release();}}
  async function create(){await mutate(async()=>{requestKey.current??=crypto.randomUUID();const result=await apiClient.post<Preview>(`${base}/field-previews`,{request_key:requestKey.current});setPreview(result);setSelected(result.selected_keys);setFilter('');setQuery('');requestKey.current=null;});}
  async function read(page:number,search=filter){if(!preview||busy||reading)return;const version=++readVersion.current;setReading(true);setError(null);try{const result=await apiClient.get<Preview>(`${base}/field-previews/${preview.id}?page=${page}&q=${encodeURIComponent(search)}`);if(version===readVersion.current){setPreview(result);setFilter(search);}}catch(cause){if(version===readVersion.current)setError(cause);}finally{if(version===readVersion.current)setReading(false);}}
  async function review(){if(!preview)return;await mutate(async()=>{const result=await apiClient.post<Preview>(`${base}/field-previews/${preview.id}/review`,{expected_version:preview.version,selected_field_keys:selected});setPreview(result);setSelected(result.selected_keys);setFilter('');setQuery('');});}
  const pending=disabled||busy||reading,eligible=preview?.fields.filter(field=>field.state==='changed')??[],allPage=eligible.length>0&&eligible.every(field=>selected.includes(field.key));
  return <Card className="min-w-0 overflow-hidden" data-import-field-review="true" aria-label="Đối chiếu từng trường Excel">
    <div className="flex min-w-0 flex-wrap items-start justify-between gap-4 border-b border-border p-4 sm:p-5"><div className="min-w-0 max-w-3xl"><p className="text-xs font-semibold uppercase tracking-wide text-primary">Đối chiếu trước khi ghi dữ liệu</p><h2 className="mt-1 text-base font-semibold">Chọn rõ từng trường cần thay đổi</h2><p className="mt-2 text-sm text-muted-foreground">Mặc định giữ dữ liệu hiện có. Ô trống không xóa giá hoặc thông số. Model hãng và mã nội bộ được bảo toàn.</p></div><Button type="button" variant={preview?'secondary':'primary'} disabled={pending || !canReview} onClick={()=>void create()}>{busy&&!preview?'Đang đối chiếu…':preview?'Đối chiếu lại nguồn':'Tạo bản đối chiếu'}</Button></div>
    <div className="space-y-4 p-4 sm:p-5"><FormFeedback error={error} context="import-action"/>
      {!preview&&<p className="text-sm text-muted-foreground">Hoàn tất duyệt dữ liệu tạm, tạo bản đối chiếu, chọn các trường rồi duyệt lựa chọn trước khi áp dụng.</p>}
      {preview&&<>
        <div className="flex flex-wrap items-center gap-2 text-sm" role="status"><Badge tone={preview.status==='reviewed'&&!dirty?'success':'info'}>{preview.status==='reviewed'&&!dirty?'Đã duyệt lựa chọn':'Đang chọn trường'}</Badge><span>{preview.summary.total.toLocaleString('vi-VN')} trường · {preview.summary.changed.toLocaleString('vi-VN')} có thay đổi · <strong>{selected.length.toLocaleString('vi-VN')} đã chọn</strong></span></div>
        <form className="flex min-w-0 flex-wrap items-end gap-2" onSubmit={event=>{event.preventDefault();void read(1,query.trim());}}><label className="min-w-0 flex-1 text-sm" htmlFor="import-field-search">Tìm model, biến thể hoặc tên trường<Input id="import-field-search" className="mt-1" value={query} disabled={pending} onChange={event=>setQuery(event.target.value)} placeholder="Nhập model hoặc thông số…" maxLength={255}/></label><Button type="submit" variant="secondary" disabled={pending}>Lọc trường</Button></form>
        <div className="rounded-sm border border-border" aria-busy={pending}>
          <div className="flex items-center gap-2 border-b border-border bg-surface px-2 py-1 text-sm"><Checkbox aria-label="Chọn các trường thay đổi trên trang này" checked={allPage} indeterminate={!allPage&&eligible.some(field=>selected.includes(field.key))} disabled={pending||!eligible.length} onChange={()=>setSelected(current=>allPage?current.filter(key=>!eligible.some(field=>field.key===key)):[...new Set([...current,...eligible.map(field=>field.key)])])}/><span>Chọn các trường thay đổi trên trang này</span></div>
          {preview.fields.length===0&&<p className="p-4 text-sm text-muted-foreground">Không có trường phù hợp bộ lọc.</p>}
          <ol className="divide-y divide-border">{preview.fields.filter(field=>field.state==='changed'||field.state==='conflicted').map(field=><FieldRow key={field.key} field={field} checked={selected.includes(field.key)} pending={pending} onToggle={()=>setSelected(current=>current.includes(field.key)?current.filter(key=>key!==field.key):[...current,field.key])}/>)}</ol>
          {preview.fields.some(field=>!['changed','conflicted'].includes(field.state))&&<details className="border-t border-border"><summary className="cursor-pointer px-4 py-3 text-sm font-medium">{preview.fields.filter(field=>!['changed','conflicted'].includes(field.state)).length} trường giữ nguyên trên trang này · Model và ô trống</summary><ol className="divide-y divide-border border-t border-border">{preview.fields.filter(field=>!['changed','conflicted'].includes(field.state)).map(field=><FieldRow key={field.key} field={field} checked={false} pending={pending} onToggle={()=>{}}/>)}</ol></details>}
        </div>
        {preview.pagination.total>preview.pagination.page_size&&<nav aria-label="Trang đối chiếu trường"><Pagination page={preview.pagination.page} pageSize={preview.pagination.page_size} total={preview.pagination.total} onPageChange={next=>void read(next)} disabled={pending}/></nav>}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4"><div className="min-w-0 text-sm text-muted-foreground"><p>Sản phẩm đang công bố sẽ tạo bản sửa chờ duyệt.</p><p className="mt-1">Bản đối chiếu có hiệu lực đến {new Date(preview.expires_at).toLocaleTimeString('vi-VN',{hour:'2-digit',minute:'2-digit'})}.</p></div><Button type="button" disabled={pending||!canReview||preview.status==='reviewed'&&!dirty} onClick={()=>void review()}>{busy?'Đang lưu lựa chọn…':selected.length?`Duyệt ${selected.length} trường đã chọn`:'Duyệt giữ nguyên dữ liệu hiện có'}</Button></div>
      </>}
    </div>
  </Card>;
}
function FieldRow({field,checked,pending,onToggle}:{field:Field;checked:boolean;pending:boolean;onToggle:()=>void}){
  const variant=field.target_kind==='variant',destination=variant?field.model_code||field.target_name:field.target_name;
  return <li className="min-w-0 p-3 sm:p-4" data-import-field={field.label}>
    <div className="flex min-w-0 items-start gap-2"><Checkbox checked={checked} disabled={pending||field.state!=='changed'} aria-label={`Áp dụng ${field.label}${variant?` cho ${destination}`:` cho nhóm ${destination}`}`} onChange={onToggle}/><div className="min-w-0 flex-1 pt-1"><div className="flex flex-wrap items-center gap-2"><h3 className="font-semibold [overflow-wrap:anywhere]">{field.label}</h3><Badge tone={field.state==='conflicted'?'warning':field.state==='changed'?'info':'default'}>{states[field.state]}</Badge></div><p className="mt-1 text-sm [overflow-wrap:anywhere]">{variant?field.model_code?`Model hãng: ${destination}`:`Biến thể: ${destination}`:`Nhóm sản phẩm: ${destination}`}</p>{variant&&!field.model_code&&field.target_external_code&&<p className="mt-1 text-xs [overflow-wrap:anywhere]">Mã nguồn: {field.target_external_code}</p>}<p className="mt-1 text-xs text-muted-foreground [overflow-wrap:anywhere]">{field.source_header?`Cột Excel: ${field.source_header} · `:''}{field.reason}</p></div></div>
    <dl className="mt-3 grid min-w-0 gap-3 sm:grid-cols-3"><Cell title="Hiện tại" item={field.before}/><Cell title={field.source_kind==='excel'?'Trong Excel':'Dữ liệu tạm đã duyệt'} item={field.incoming}/><Cell title={checked?'Sau khi áp dụng lựa chọn':'Giữ nguyên'} item={checked?field.proposed:field.before} selected={checked}/></dl>
    {field.normalized.status!=='raw'&&<div className="mt-3 border-t border-border pt-3 text-xs text-muted-foreground"><p>Diễn giải tham khảo: <span className="font-medium text-text">{canonicalDisplay(field.normalized)}</span> · Chưa xác minh</p>{field.normalized.reasons.length>0&&<p className="mt-1">{field.normalized.reasons.map(technicalReason).join(' ')}</p>}<p className="mt-1">Import lưu giá trị gốc; xác minh thông số được thực hiện riêng.</p></div>}
    {field.match&&<p className="mt-2 text-xs text-muted-foreground [overflow-wrap:anywhere]">{field.match.method==='manufacturer_model'?'Ghép đúng mã model hãng':field.match.method==='external_code'?'Ghép đúng mã nguồn':'Liên kết nhóm đã rà soát'} · {field.match.source_file}{field.match.source_rows?.length?` · Dòng ${field.match.source_rows.join(', ')}`:field.match.source_row?` · Dòng ${field.match.source_row}`:''}</p>}
  </li>;
}
function Cell({title,item,selected=false}:{title:string;item:Value;selected?:boolean}){return <div className={`min-w-0 ${selected?'border-l-2 border-primary/40 pl-3':''}`}><dt className="text-xs text-muted-foreground">{title}</dt><dd className="mt-1 whitespace-pre-wrap text-sm [overflow-wrap:anywhere]">{value(item)}</dd></div>;}

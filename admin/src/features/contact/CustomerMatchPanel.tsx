'use client';
import Link from 'next/link';
import {useCallback,useEffect,useId,useRef,useState} from 'react';
import {useAuthState} from '@/features/auth/useAuthState';
import {apiClient,ApiClientError} from '@/lib/api-client';
import type {RequestWriteGate} from './requestWriteGate';
type Customer={id:string;full_name:string;phone:string|null;email:string|null;company_name:string|null;archived:boolean;fingerprint:string};
type Detail={review:{id:string;status:string;reason:string;candidates_truncated:boolean}|null;request_version:number;request_archived:boolean;can_resolve:boolean;linked_customer:Customer|null;selected_customer:Customer|null;candidates:Customer[];unavailable_candidates:number};
type Props={source:'contact'|'quote';id:string;version:unknown;writeGate:RequestWriteGate;onResolved:()=>Promise<void>};
const reasons:Record<string,string>={ambiguous_identifiers:'Số điện thoại và email khớp nhiều hồ sơ.',conflicting_identifiers:'Thông tin liên hệ đang mâu thuẫn với hồ sơ đã lưu.',insufficient_identifiers:'Chưa đủ thông tin định danh để tự liên kết hồ sơ.'};
export function CustomerMatchPanel(props:Props){
  const auth=useAuthState();if(!auth.permissions.includes('customer.read')||!auth.permissions.includes(`${props.source}.read`))return null;
  return <MatchContent key={auth.user?.id+':'+auth.permissions.join('|')} {...props}/>;
}
function MatchContent({source,id,version,writeGate,onResolved}:Props){
  const path=`/song-thanh/request-work/${source}/${id}/customer-match`,formId=useId();
  const [data,setData]=useState<Detail|null>(null),[selected,setSelected]=useState<Customer|null>(null),[confirmed,setConfirmed]=useState(false),[loading,setLoading]=useState(true),[busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState(''),[query,setQuery]=useState(''),[found,setFound]=useState<Array<Pick<Customer,'id'|'full_name'|'phone'|'email'>>>([]);
  const epoch=useRef(0),selectedId=useRef<string|null>(null),request=useRef<{signature:string;key:string}|null>(null);
  const load=useCallback(async()=>{
    const current=++epoch.current;setLoading(true);setError('');
    try{const result=await apiClient.get<Detail>(path+(selectedId.current?'?customer_id='+selectedId.current:''));if(current===epoch.current){setData(result);setConfirmed(false);setSelected(result.selected_customer??result.candidates.find(row=>row.id===selectedId.current)??null);}}
    catch(error){if(current===epoch.current){setData(null);setSelected(null);setError(error instanceof ApiClientError?error.serverMessage:'Chưa kiểm tra được liên kết hồ sơ. Hãy thử lại.');}}
    finally{if(current===epoch.current)setLoading(false);}
  },[path]);
  useEffect(()=>{void load();return()=>{epoch.current++;};},[load,version]);
  async function choose(customerId:string){setBusy(true);setError('');try{const result=await apiClient.get<Detail>(`${path}?customer_id=${encodeURIComponent(customerId)}`);setData(result);setSelected(result.selected_customer);selectedId.current=customerId;setConfirmed(false);setNotice('');}catch(error){setError(error instanceof ApiClientError?error.serverMessage:'Chưa tải được hồ sơ đã chọn.');}finally{setBusy(false);}}
  async function search(){setBusy(true);setError('');try{if(query.trim().length<2){setError('Nhập ít nhất hai ký tự tên, số điện thoại hoặc email.');return;}const result=await apiClient.get<{items:typeof found}>(`/song-thanh/customers?q=${encodeURIComponent(query.trim())}&page_size=10&deleted_scope=all`);setFound(result.items);}catch(error){setError(error instanceof ApiClientError?error.serverMessage:'Chưa tìm được hồ sơ.');}finally{setBusy(false);}}
  const stalePreview=Number(data?.request_version)!==Number(version);
  async function save(){if(!data||!selected||!confirmed||busy||loading||stalePreview||writeGate.busy||!writeGate.begin())return;setBusy(true);setError('');setNotice('');
    const body={customer_id:selected.id,expected_profile_fingerprint:selected.fingerprint,expected_version:data.request_version,confirmed:true};
    const signature=JSON.stringify([path,body]);if(request.current?.signature!==signature)request.current={signature,key:crypto.randomUUID()};
    try{await apiClient.post(`${path}/resolve`,{...body,request_key:request.current.key});setNotice('Đã xác nhận liên kết hồ sơ khách. Các hồ sơ gốc giữ nguyên.');await load();await onResolved();}
    catch(error){setError(error instanceof ApiClientError?error.serverMessage:'Chưa xác nhận được. Thông tin đã chọn được giữ để thử lại.');}finally{writeGate.end();setBusy(false);}
  }
  if(!loading&&!error&&!data?.review)return null;
  return <section aria-label="Đối chiếu hồ sơ khách" className="space-y-3 rounded-xl border border-amber-200 bg-amber-50/40 p-4">
    <h2 className="font-semibold text-text">Đối chiếu hồ sơ khách</h2>
    {loading&&!data?<p role="status" className="text-sm text-muted-foreground">Đang kiểm tra liên kết hồ sơ…</p>:null}
    {error?<p role="alert" className="text-sm text-red-800">{error} <button type="button" className="min-h-9 text-primary underline" onClick={()=>void load()}>Nạp lại hồ sơ</button></p>:null}
    {data?.review?.status==='resolved'?<p className="text-sm">Đã xác nhận liên kết{data.linked_customer?<> với <Link href={`/customers/${data.linked_customer.id}`} className="font-semibold text-primary underline">{data.linked_customer.full_name}</Link></>:'.'}</p>:data?.review?<>
      <p className="text-sm text-text">{reasons[data.review.reason]??'Cần xác nhận hồ sơ liên quan.'} Yêu cầu vẫn được tiếp nhận; hệ thống chưa gắn vào hồ sơ nào.</p>
      <p className="text-xs text-muted-foreground">Chỉ liên kết yêu cầu sau khi kiểm tra. Thao tác này không gộp khách, sửa thông tin hay khôi phục hồ sơ lưu trữ.</p>
      {stalePreview&&<div role="status" className="space-y-2 text-sm"><p>Yêu cầu đã thay đổi. Tải lại để tiếp tục đối chiếu; nội dung ghi chú đang nhập được giữ nguyên.</p><button type="button" className="min-h-10 text-primary underline" disabled={busy||writeGate.busy} onClick={()=>void onResolved()}>Tải lại yêu cầu để đối chiếu</button></div>}
      <fieldset disabled={busy||loading||writeGate.busy||!data.can_resolve} className="space-y-2"><legend className="mb-2 text-sm font-semibold">Hồ sơ cần đối chiếu</legend>{data.candidates.map(customer=><label key={customer.id} className="flex min-h-11 items-start gap-3 rounded-lg border border-border bg-panel p-3 text-sm"><input className="mt-1" type="radio" name={formId} checked={selected?.id===customer.id} onChange={()=>{selectedId.current=customer.id;setSelected(customer);setConfirmed(false);setNotice('');}}/><span className="min-w-0 break-words [overflow-wrap:anywhere]"><span className="font-semibold">{customer.full_name}</span>{customer.archived?' · Đã lưu trữ':''}<span className="mt-1 block">{[customer.phone,customer.email,customer.company_name].filter(Boolean).join(' · ')}</span></span></label>)}</fieldset>
      {data.unavailable_candidates||data.review.candidates_truncated?<p className="text-xs text-muted-foreground">Một phần hồ sơ cũ không còn hoặc danh sách ứng viên bị giới hạn. Dùng tìm kiếm để chọn hồ sơ cần kiểm tra.</p>:null}
      {data.can_resolve?<>
        <details className="space-y-2"><summary className="cursor-pointer text-sm font-medium text-primary">Tìm hồ sơ khác</summary><div className="flex flex-wrap items-end gap-2"><label className="min-w-0 flex-1 text-sm">Tên hoặc thông tin liên hệ<input className="mt-1 min-h-10 w-full rounded-lg border border-border bg-panel px-3" maxLength={200} value={query} onChange={event=>setQuery(event.target.value)}/></label><button type="button" className="min-h-10 px-2 text-sm text-primary" disabled={busy||loading||writeGate.busy} onClick={()=>void search()}>Tìm hồ sơ</button></div><ul className="space-y-1">{found.map(customer=><li key={customer.id}><button type="button" className="min-h-10 w-full break-words rounded-lg border border-border bg-panel p-2 text-left text-sm [overflow-wrap:anywhere]" disabled={busy||loading||writeGate.busy} onClick={()=>void choose(customer.id)}>{customer.full_name} · {[customer.phone,customer.email].filter(Boolean).join(' · ')}</button></li>)}</ul></details>
        {selected?<div className="rounded-lg border border-border bg-panel p-3 text-sm"><p className="font-semibold">Hồ sơ đã chọn: {selected.full_name}</p><p className="mt-1 break-words [overflow-wrap:anywhere]">{[selected.phone,selected.email].filter(Boolean).join(' · ')}</p>{selected.archived?<p className="mt-1">Hồ sơ này đang lưu trữ; liên kết không khôi phục hồ sơ.</p>:null}</div>:null}
        <label className="flex min-h-10 items-start gap-2 text-sm"><input className="mt-1" type="checkbox" checked={confirmed} disabled={!selected||busy||loading||stalePreview||writeGate.busy||data.request_archived} onChange={event=>setConfirmed(event.target.checked)}/><span>Tôi đã kiểm tra và xác nhận đây là hồ sơ cần liên kết với yêu cầu này.</span></label>
        <button type="button" disabled={!confirmed||!selected||busy||loading||stalePreview||writeGate.busy||data.request_archived} onClick={()=>void save()} className="min-h-10 rounded-lg bg-primary px-4 text-sm font-semibold text-white disabled:opacity-50">{busy?'Đang xác nhận…':'Xác nhận liên kết hồ sơ'}</button>
      </>:<p className="text-sm text-muted-foreground">Bạn có thể xem đối chiếu. Người có quyền xác nhận liên kết hồ sơ sẽ xử lý bước này.</p>}
    </>:null}
    {notice?<p role="status" className="text-sm text-primary">{notice}</p>:null}
  </section>;
}

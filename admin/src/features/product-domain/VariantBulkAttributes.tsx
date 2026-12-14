'use client';

import Link from 'next/link';
import {useRef,useState} from 'react';
import {Button} from '@/components/ui/Button';
import {Input} from '@/components/ui/Input';
import {Modal} from '@/components/ui/Modal';
import {ErrorMessagePanel} from '@/components/ui/ErrorMessagePanel';
import {apiClient} from '@/lib/api-client';

type State='ready'|'applied'|'pending_review'|'skipped'|'blocked'|'conflicted'|'failed';
interface Row{variant_id:string;group_id:string|null;model_code:string|null;variant_name:string|null;status:State;reason:string;message?:string;before:string|null;revision_id?:string;review_status?:string;normalized?:{status:string;quantity?:{min:number;max:number;unit:string}|null;verified:false};}
interface Job{id:string;input:{attribute_name:string;attribute_value:string};rows:Row[];counts:Record<State,number>;mixed_scope:boolean;expires_at:string;}
const labels:Record<State,string>={ready:'Chờ áp dụng',applied:'Đã sửa bản nháp',pending_review:'Đã gửi chờ duyệt',skipped:'Giữ nguyên',blocked:'Không hỗ trợ',conflicted:'Xung đột',failed:'Cần thử lại'};
const endpoint='/song-thanh/variant-attribute-bulk';

export function VariantBulkAttributes({ids}:{ids:string[]}){
  const [targetIds,setTargetIds]=useState<string[]>([]);
  const [open,setOpen]=useState(false),[name,setName]=useState(''),[value,setValue]=useState(''),[add,setAdd]=useState(false);
  const [job,setJob]=useState<Job|null>(null),[selected,setSelected]=useState<string[]>([]),[confirmed,setConfirmed]=useState(false);
  const [busy,setBusy]=useState(false),[error,setError]=useState<unknown>(null);
  const writing=useRef(false),previewRequest=useRef<{signature:string;key:string}|null>(null);
  function changed(){setJob(null);setSelected([]);setConfirmed(false);setError(null);}
  async function preview(){
    if(writing.current)return;writing.current=true;setBusy(true);setError(null);
    try{
      const input={variant_ids:targetIds,attribute_name:name,attribute_value:value,add_if_missing:add},signature=JSON.stringify(input);
      if(job||previewRequest.current?.signature!==signature)previewRequest.current={signature,key:crypto.randomUUID()};
      const next=await apiClient.post<Job>(`${endpoint}/preview`,{...input,request_key:previewRequest.current!.key});
      setJob(next);setSelected(next.rows.filter(row=>row.status==='ready').map(row=>row.variant_id));setConfirmed(false);
    }catch(cause){setError(cause);}finally{writing.current=false;setBusy(false);}
  }
  async function apply(){
    if(!job||!confirmed||!selected.length||writing.current)return;writing.current=true;setBusy(true);setError(null);
    try{const next=await apiClient.post<Job>(`${endpoint}/${job.id}/apply`,{variant_ids:selected});setJob(next);setSelected(next.rows.filter(row=>row.status==='failed').map(row=>row.variant_id));setConfirmed(false);}
    catch(cause){setError(cause);}finally{writing.current=false;setBusy(false);}
  }
  async function refresh(){
    if(!job||writing.current)return;writing.current=true;setBusy(true);setError(null);
    try{setJob(await apiClient.get<Job>(`${endpoint}/${job.id}`));}catch(cause){setError(cause);}finally{writing.current=false;setBusy(false);}
  }
  return <div className={ids.length||open?'border-t border-border bg-panel px-4 py-3':undefined}>
    {ids.length>0&&<Button type="button" variant="secondary" onClick={()=>{setTargetIds([...ids]);changed();setOpen(true);}}>Sửa một thuộc tính cho {ids.length} biến thể</Button>}
    <Modal open={open} title="Sửa thuộc tính kỹ thuật hàng loạt" panelClassName="max-w-5xl" closeDisabled={busy} onClose={()=>setOpen(false)}>
      <div className="min-w-0 space-y-4">
        <p className="text-sm text-muted-foreground">Chỉ sửa giá trị của đúng thuộc tính biến thể đã chọn. Giá, ảnh, model và trạng thái được giữ nguyên. Sản phẩm đã công bố sẽ gửi bản sửa chờ duyệt.</p>
        {Boolean(error)&&<ErrorMessagePanel error={error} context="action" compact/>}
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="min-w-0 text-sm font-medium">Tên thuộc tính đúng như trong biến thể<Input value={name} maxLength={128} disabled={busy} placeholder="Ví dụ: Công suất" onChange={event=>{setName(event.target.value);changed();}}/></label>
          <label className="min-w-0 text-sm font-medium">Giá trị mới, kèm đơn vị khi có<Input value={value} maxLength={4000} disabled={busy} placeholder="Ví dụ: 150 W" onChange={event=>{setValue(event.target.value);changed();}}/></label>
        </div>
        <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={add} disabled={busy} onChange={event=>{setAdd(event.target.checked);changed();}}/>Thêm thuộc tính này vào biến thể còn thiếu. Ô trống không phải lệnh xóa.</label>
        <Button type="button" variant="secondary" disabled={busy||!name.trim()||!value.trim()||targetIds.length>100} onClick={()=>void preview()}>{busy?'Đang xử lý...':job?'Tạo bản xem trước mới':'Xem trước từng biến thể'}</Button>
        {targetIds.length>100&&<p role="alert">Mỗi lượt tối đa 100 biến thể; hãy giảm số dòng đã chọn.</p>}
        {job&&<>
          {job.mixed_scope&&<p role="status" className="rounded-md border border-warning p-3 text-sm">Các biến thể thuộc nhiều phạm vi danh mục/hãng. Hãy đối chiếu cách diễn giải và từng dòng trước khi áp dụng.</p>}
          <div role="status" aria-label="Kết quả cập nhật thuộc tính" className="flex flex-wrap gap-3 text-sm">{Object.entries(labels).map(([state,label])=><span key={state}>{label}: <strong>{job.counts[state as State]}</strong></span>)}</div>
          <div className="max-h-[55vh] space-y-3 overflow-y-auto pr-1" aria-label="Xem trước từng biến thể">
            {job.rows.map(row=><article key={row.variant_id} aria-label={`Biến thể ${row.model_code||row.variant_name||row.variant_id}`} className="min-w-0 space-y-2 rounded-md border border-border p-3 text-sm [overflow-wrap:anywhere]">
              <p className="font-semibold">Model hãng: {row.model_code||'Chưa có mã model'}</p>
              <p>{labels[row.status]} · {row.message||row.reason}</p>
              <div className="grid min-w-0 gap-2 sm:grid-cols-2"><p className="whitespace-pre-wrap">Trước: {row.before??'Chưa có'}</p><p className="whitespace-pre-wrap">Đề xuất: {job.input.attribute_value}</p></div>
              {row.normalized?.quantity?<p className="text-muted-foreground">Diễn giải tham khảo: {row.normalized.quantity.min}{row.normalized.quantity.max!==row.normalized.quantity.min?`–${row.normalized.quantity.max}`:''} {row.normalized.quantity.unit}. Chưa tự xác minh thông số.</p>:row.normalized?.status==='unknown'?<p className="text-muted-foreground">Chưa có diễn giải chuẩn; đây là chỉnh sửa dữ liệu nguồn.</p>:null}
              {['ready','failed'].includes(row.status)&&<label className="flex items-center gap-2"><input type="checkbox" checked={selected.includes(row.variant_id)} disabled={busy} onChange={event=>setSelected(current=>event.target.checked?[...current,row.variant_id]:current.filter(id=>id!==row.variant_id))}/>Áp dụng cho biến thể này</label>}
              <div className="flex flex-wrap gap-3"><Link href={`/product-variants/${row.variant_id}`} className="text-primary underline">Mở biến thể</Link>{row.revision_id&&row.group_id&&<Link href={`/product-groups/${row.group_id}?revision=${row.revision_id}`} className="text-primary underline">Xem bản sửa · {({published:'đã công bố',rejected:'bị từ chối',pending_review:'chờ duyệt'}as Record<string,string>)[row.review_status??'']||'cần kiểm tra'}</Link>}</div>
            </article>)}
          </div>
          <p className="text-sm text-muted-foreground">Mỗi biến thể được xử lý độc lập. Có dòng lỗi không có nghĩa cả lượt thành công; thử lại không làm lại dòng đã xử lý. Dòng xung đột cần bản xem trước mới.</p>
          <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={confirmed} disabled={busy||selected.length===0} onChange={event=>setConfirmed(event.target.checked)}/>Tôi đã đối chiếu các dòng được chọn và chỉ muốn sửa thuộc tính này.</label>
          <div className="flex flex-wrap gap-2"><Button type="button" disabled={busy||!confirmed||selected.length===0} onClick={()=>void apply()}>Áp dụng {selected.length} dòng đã chọn</Button><Button type="button" variant="secondary" disabled={busy} onClick={()=>void refresh()}>Tải kết quả hiện tại</Button></div>
        </>}
      </div>
    </Modal>
  </div>;
}

'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';
import { ApiClientError,apiClient } from '@/lib/api-client';
import {useAuthState} from '@/features/auth/useAuthState';
import {MediaThumbnail} from '@/features/mediaAssistant/MediaThumbnail';
import {ImportRevisionDiff} from './ImportRevisionDiff';
import {canPublishProductRevisions} from './productRevisionActions';

interface Revision {
  id: string; author_name: string | null; is_stale: boolean; status: 'pending_review' | 'published' | 'rejected';
  base_snapshot: Record<string, unknown>; patch: Record<string, unknown>;
  submitted_at: string; decided_at: string | null; review_reason: string | null;
}
const labels: Record<string, string> = { model_code:'Mã sản phẩm / Model',spec_groups:'Thông số kỹ thuật sản phẩm',name: 'Tên sản phẩm', slug: 'Đường dẫn', category_id: 'Danh mục', brand_id: 'Thương hiệu', short_description: 'Mô tả ngắn', detailed_description: 'Mô tả chi tiết', thumbnail_file_id: 'Ảnh đại diện', seo_title: 'Tiêu đề SEO', seo_description: 'Mô tả SEO', seo_og_image_file_id: 'Ảnh chia sẻ', status: 'Trạng thái hoạt động', sort_order: 'Thứ tự' };
function text(value: unknown) { if(Array.isArray(value))return value.map(object).map(group=>`${String(group.group_name??'Thông số kỹ thuật')}\n${(Array.isArray(group.items)?group.items:[]).map(object).map(item=>`${item.spec_name}: ${item.spec_value}`).join('\n')}`).join('\n\n')||'Chưa có';return value == null ? 'Chưa có' : String(value); }
export function ProductRevisions(props:Parameters<typeof ProductRevisionsContent>[0]){
  const auth=useAuthState();
  return <ProductRevisionsContent key={`${auth.user?.id??''}:${[...auth.roles].sort().join(',')}:${[...auth.permissions].sort().join(',')}`} {...props}/>;
}
function ProductRevisionsContent({ productId, refreshKey, canReview, canEdit, onChanged, onEdit }: {
  productId: string; refreshKey: string; canReview: boolean; canEdit: boolean;
  onChanged: () => Promise<void>; onEdit: (patch: Record<string, unknown>) => void;
}) {
  const auth=useAuthState(),reviewer=canReview&&canPublishProductRevisions(auth.roles,auth.permissions);
  const [items,setItems]=useState<Revision[]>([]),[loading,setLoading]=useState(true),[busy,setBusy]=useState(false);
  const [error,setError]=useState<unknown>(null),[notice,setNotice]=useState('');
  const [decision,setDecision]=useState<{item:Revision;action:'publish'|'reject'}|null>(null);
  const [resolution,setResolution]=useState<{item:Revision;preview:Resolution}|null>(null);
  const focused=useRef('');
  const root=`/song-thanh/product-groups/${productId}/revisions`;
  useEffect(()=>{
    let active=true;setLoading(true);setError(null);
    apiClient.get<{items:Revision[]}>(root).then(data=>{if(active)setItems(data.items);}).catch(cause=>{if(active)setError(cause);}).finally(()=>{if(active)setLoading(false);});
    return()=>{active=false;};
  },[root,refreshKey]);
  useEffect(()=>{
    if(loading)return;
    const id=new URLSearchParams(window.location.search).get('revision')||window.location.hash.replace('#revision-','');
    if(!/^[0-9a-f-]{36}$/i.test(id)||focused.current===`${productId}:${id}`)return;
    const element=document.getElementById(`revision-${id}`);
    if(!element)return;
    focused.current=`${productId}:${id}`;
    let parent:HTMLElement|null=element;
    while(parent){if(parent instanceof HTMLDetailsElement)parent.open=true;parent=parent.parentElement;}
    element?.scrollIntoView({block:'center'});
  },[items,loading,productId]);
  async function refreshed(message:string){
    setItems((await apiClient.get<{items:Revision[]}>(root)).items);setNotice(message);
    setDecision(null);setResolution(null);window.dispatchEvent(new Event('operations-inbox-changed'));await onChanged();
  }
  async function decide(){
    if(!decision||busy)return;setBusy(true);setError(null);
    try{await apiClient.post(`${root}/${decision.item.id}/decision`,{decision:decision.action,reason:decision.action==='reject'?'Giữ nội dung hiện tại sau khi xem thay đổi.':undefined});await refreshed(decision.action==='publish'?'Đã cập nhật lên website.':'Đã giữ nội dung hiện tại và đóng yêu cầu.');}
    catch(cause){setError(cause);}finally{setBusy(false);}
  }
  async function inspect(item:Revision){
    setBusy(true);setError(null);setNotice('');
    try{setResolution({item,preview:await apiClient.get<Resolution>(`${root}/${item.id}/resolution`)});}catch(cause){setError(cause);}finally{setBusy(false);}
  }
  async function resolve(choice:'apply'|'keep'){
    if(!resolution||busy)return;setBusy(true);setError(null);
    try{const result=await apiClient.post<{message:string}>(`${root}/${resolution.item.id}/resolve`,{decision:choice,expected_fingerprint:resolution.preview.current_fingerprint});await refreshed(result.message);}
    catch(cause){setError(cause);}finally{setBusy(false);}
  }
  const pending=items.filter(item=>item.status==='pending_review'),history=items.filter(item=>item.status!=='pending_review');
  return <Card className="my-5 p-5" role="region" aria-label="Bản sửa sản phẩm">
    <h2 className="text-base font-semibold">{pending.length?`Cần xử lý · ${pending.length} thay đổi`:'Thay đổi sản phẩm'}</h2>
    <RevisionError error={!decision&&!resolution?error:null}/>
    {notice&&<p role="status" className="mt-3 text-sm text-emerald-800">{notice}</p>}
    {loading&&<p role="status">Đang tải thay đổi…</p>}
    {!loading&&!pending.length&&<p className="mt-3 text-sm text-muted-foreground">Không còn thay đổi chờ xử lý.</p>}
    {pending.map(item=><article key={item.id} id={`revision-${item.id}`} className="mt-4 scroll-mt-24 rounded-md border border-border p-4" aria-label="Thay đổi cần xử lý">
      <h3 className="text-sm font-semibold">{changeTitle(item)}</h3>
      <p className="mt-1 text-xs text-muted-foreground">{item.author_name||'Nhân viên'} · {new Date(item.submitted_at).toLocaleString('vi-VN',{timeZone:'Asia/Ho_Chi_Minh'})}</p>
      {item.is_stale?<p className="my-3 text-sm">Sản phẩm đã được sửa thêm sau khi gửi yêu cầu này. Xem phần còn khác để chọn áp dụng hoặc giữ nội dung hiện tại.</p>:<ChangeDiff revision={item}/>}
      {reviewer?<div className="mt-3 flex flex-wrap gap-2">
        <Button type="button" disabled={busy} onClick={()=>item.is_stale?void inspect(item):setDecision({item,action:'publish'})}>{item.is_stale?'Xem và xử lý':'Áp dụng lên website'}</Button>
        <Button type="button" variant="secondary" disabled={busy} onClick={()=>setDecision({item,action:'reject'})}>Giữ nội dung hiện tại</Button>
      </div>:<p className="mt-3 text-sm text-muted-foreground">Đang chờ Super Admin xem và áp dụng thay đổi.</p>}
    </article>)}
    {history.length>0&&<details className="mt-5 border-t border-border pt-4"><summary className="min-h-11 cursor-pointer text-sm font-medium">Lịch sử đã xử lý ({history.length})</summary>{history.map(item=><details id={`revision-${item.id}`} key={item.id} className="mt-3 scroll-mt-24 border-l-2 border-border pl-3"><summary className="min-h-11 cursor-pointer text-sm">{item.status==='published'?'Đã cập nhật website':'Đã đóng yêu cầu'} · {changeTitle(item)} · {new Date(item.decided_at||item.submitted_at).toLocaleString('vi-VN',{timeZone:'Asia/Ho_Chi_Minh'})}</summary><ChangeDiff revision={item}/>{item.review_reason&&<p className="mt-2 text-sm">{item.review_reason}</p>}</details>)}</details>}
    <Modal open={!!decision} title={decision?.action==='publish'?'Áp dụng thay đổi lên website?':'Giữ nội dung hiện tại?'} closeDisabled={busy} onClose={()=>{setDecision(null);setError(null);}}>
      <p className="text-sm">{decision?.action==='publish'?'Nội dung bên trên sẽ được cập nhật lên website.':'Yêu cầu thay đổi này sẽ được đóng. Nội dung đang dùng được giữ nguyên.'}</p>
      <RevisionError error={error}/>
      <div className="mt-5 flex flex-wrap justify-end gap-2"><Button type="button" variant="secondary" disabled={busy} onClick={()=>{setDecision(null);setError(null);}}>Quay lại</Button><Button type="button" disabled={busy} onClick={()=>void decide()}>{decision?.action==='publish'?'Áp dụng thay đổi':'Giữ hiện tại và đóng yêu cầu'}</Button></div>
    </Modal>
    <Modal open={!!resolution} title="Xử lý thay đổi còn vướng" closeDisabled={busy} onClose={()=>{setResolution(null);setError(null);}}>
      {resolution&&<>
        <p className="mb-3 text-sm">{!resolution.preview.has_changes?'Nội dung đề xuất đã có trên website. Chỉ cần đóng yêu cầu cũ.':resolution.preview.requires_choice?'Nội dung này đã được sửa khác với đề xuất cũ. Chọn nội dung bạn muốn dùng sau khi xem hai bên.':'Đây là nội dung hiện tại và kết quả sau khi áp dụng phần thay đổi còn thiếu.'}</p>
        {resolution.preview.has_changes&&<ChangeDiff revision={{...resolution.item,base_snapshot:resolution.preview.current_snapshot,patch:resolution.preview.patch}}/>}
        {resolution.preview.message&&<p className="mt-3 text-sm text-muted-foreground">{resolution.preview.message}</p>}
        {!resolution.preview.can_apply&&canEdit&&(resolution.item.patch.import_edit?<Link href="/import" className="inline-flex min-h-11 items-center text-primary underline">Mở lô nhập để chỉnh</Link>:resolution.item.patch.child_edit?<Link href={typeof object(resolution.item.patch.child_edit).variant_id==='string'?`/product-variants/${object(resolution.item.patch.child_edit).variant_id}`:`/product-groups/${productId}?view=images`} className="inline-flex min-h-11 items-center text-primary underline">Mở nội dung để chỉnh</Link>:<Button type="button" variant="secondary" onClick={()=>{onEdit(resolution.item.patch);setResolution(null);}}>Chỉnh lại nội dung</Button>)}
        <RevisionError error={error}/>
        {error&&<Button type="button" variant="secondary" disabled={busy} onClick={()=>void inspect(resolution.item)}>Đọc lại nội dung mới</Button>}
        <div className="mt-5 flex flex-wrap justify-end gap-2"><Button type="button" variant="secondary" disabled={busy} onClick={()=>{setResolution(null);setError(null);}}>Quay lại</Button>{resolution.preview.has_changes&&<Button type="button" variant="secondary" disabled={busy} onClick={()=>void resolve('keep')}>Giữ hiện tại và đóng yêu cầu</Button>}{resolution.preview.can_apply&&<Button type="button" disabled={busy} onClick={()=>void resolve('apply')}>{!resolution.preview.has_changes?'Đóng yêu cầu đã xong':resolution.preview.requires_choice?'Dùng nội dung đề xuất':'Áp dụng phần còn thiếu'}</Button>}</div>
      </>}
    </Modal>
  </Card>;
}

type Resolution={current_snapshot:Record<string,unknown>;current_fingerprint:string;patch:Record<string,unknown>;has_changes:boolean;can_apply:boolean;requires_choice?:boolean;message:string};
function RevisionError({error}:{error:unknown}){
  if(!error)return null;
  const messages:Record<string,string>={PRODUCT_REVISION_STALE:'Nội dung vừa thay đổi. Đọc lại nội dung mới rồi chọn phần muốn áp dụng.',PRODUCT_REVISION_REVIEW_REQUIRED:'Thay đổi này cần được kiểm tra lại trong trang chỉnh sửa.',PRODUCT_REVISION_COMMIT_FAILED:'Chưa lưu được đầy đủ thay đổi, nên lần cập nhật này đã được hủy. Nội dung đang dùng vẫn giữ nguyên.',PERMISSION_DENIED:'Tài khoản hiện tại không còn quyền xử lý thay đổi này.',AUTH_FORBIDDEN:'Tài khoản hiện tại không còn quyền duyệt thay đổi này.'};
  return <p role="alert" className="my-3 rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error instanceof ApiClientError?messages[error.code]||error.message:'Chưa xử lý được thay đổi. Hãy thử lại.'}</p>;
}
function changeTitle(item:Revision){
  const child=object(item.patch.child_edit),kind=String(child.kind||'');
  if(kind==='gallery.replace')return 'Thay đổi ảnh sản phẩm';
  if(kind.startsWith('variant.'))return 'Thay đổi model sản phẩm';
  if(kind.startsWith('attribute.'))return 'Thay đổi thông số model';
  if(kind.startsWith('highlight.'))return 'Thay đổi thông số nổi bật';
  return item.patch.import_edit?'Cập nhật từ dữ liệu nhập':Object.keys(item.patch).map(key=>labels[key]||'Nội dung sản phẩm').join(', ');
}
function ChangeDiff({revision}:{revision:Revision}){
  if(revision.patch.import_edit)return <ImportRevisionDiff patch={revision.patch.import_edit} base={revision.base_snapshot}/>;
  if(revision.patch.child_edit)return <ChildRevisionDiff revision={revision}/>;
  return <dl className="my-3 divide-y divide-border text-sm">{Object.entries(revision.patch).map(([field,value])=><div className="py-3" key={field}><dt className="font-medium">{labels[field]||'Nội dung'}</dt><dd className="mt-2 grid min-w-0 gap-3 sm:grid-cols-2"><div className="min-w-0"><p className="text-xs text-muted-foreground">Hiện tại</p><p className="mt-1 max-h-48 overflow-auto whitespace-pre-wrap break-words">{text(revision.base_snapshot[field])}</p></div><div className="min-w-0"><p className="text-xs text-muted-foreground">Sau khi áp dụng</p><p className="mt-1 max-h-48 overflow-auto whitespace-pre-wrap break-words">{text(value)}</p></div></dd></div>)}</dl>;
}

function object(value:unknown):Record<string,unknown>{return value&&typeof value==='object'&&!Array.isArray(value)?value as Record<string,unknown>:{};}
function ChildRevisionDiff({revision}:{revision:Revision}){
  const edit=object(revision.patch.child_edit),variant=object(revision.base_snapshot.variant),values=object(edit.values),rows=Array.isArray(revision.base_snapshot.rows)?revision.base_snapshot.rows.map(object):[],previous=rows.find(row=>row.id===edit.record_id)??{};
  const metadata=edit.kind==='variant.update';
  const highlight=typeof edit.kind==='string'&&edit.kind.startsWith('highlight.');
  const images=Array.isArray(revision.base_snapshot.images)?revision.base_snapshot.images.map(object).sort((a,b)=>Number(a.sort_order)-Number(b.sort_order)||new Date(String(a.created_at)).getTime()-new Date(String(b.created_at)).getTime()):[];
  const priorMetadata:Record<string,unknown>={...variant,image_file_id:images[0]?.file_id??null};
  const fieldLabels:Record<string,string>={attribute_name:'Tên thông số',attribute_value:'Giá trị',display_label:'Nhãn nổi bật',display_value:'Giá trị nổi bật',display_order:'Thứ tự hiển thị',product_group_id:'Nhóm sản phẩm',external_code:'Mã nguồn hãng',model_code:'Model hãng',variant_name:'Tên biến thể',detailed_description:'Mô tả chi tiết',public_price_mode:'Chế độ giá',public_price_amount:'Giá công khai',sort_order:'Thứ tự',image_file_id:'Ảnh biến thể',archive:'Lưu trữ'};
  let entries:Array<[string,unknown,unknown]>=edit.kind==='attribute.archive'||edit.kind==='highlight.archive'?[['archive',highlight?`${text(previous.display_label)}: ${text(previous.display_value)}`:previous.attribute_value,'Đề xuất lưu trữ']]:Object.entries(values).filter(([key])=>Object.hasOwn(fieldLabels,key)).map(([key,value])=>[key,(metadata?priorMetadata:previous)[key],metadata&&key==='image_file_id'&&value===null?images[1]?.file_id??null:value]);
  if(edit.kind==='highlight.reorder'&&Array.isArray(edit.items))entries=edit.items.map(object).map(item=>{const old=rows.find(row=>row.id===item.id)??{};const key=String(item.id);fieldLabels[key]=`Thứ tự: ${text(old.display_label)}`;return[key,old.sort_order,item.sort_order];});
  const group=object(revision.base_snapshot.group),sourceLabels:Record<string,string>={manual:'Nhập tay',product_spec:'Thông số chung',variant_spec:'Spec biến thể',variant_attribute:'Thông số biến thể'};
  if(edit.kind==='gallery.replace'){
    const proposed=Array.isArray(edit.images)?edit.images.map(object):[];
    const prior=[...rows].sort((a,b)=>Number(a.sort_order)-Number(b.sort_order));
    return <section aria-label="Đối chiếu thư viện ảnh" className="my-3 min-w-0 space-y-3 text-sm">
      <p className="font-medium [overflow-wrap:anywhere]">Thư viện ảnh: {text(group.name)}</p>
      {Boolean(edit.thumbnail_file_id)&&<div><p>Ảnh đại diện đề xuất</p><MediaThumbnail file={{id:String(edit.thumbnail_file_id),original_filename:"Ảnh đại diện",mime_type:"image/*"}} alt="Ảnh đại diện đề xuất" className="h-24 w-24"/></div>}
      <div className="grid min-w-0 gap-4 sm:grid-cols-2">{[["Hiện tại",prior],["Sau khi áp dụng",proposed]].map(([title,images])=><div className="min-w-0" key={String(title)}><h3 className="mb-2 font-semibold">{String(title)} · {(images as Record<string,unknown>[]).length} ảnh</h3><ol className="space-y-3">{(images as Record<string,unknown>[]).map((image,index)=><li className="rounded-sm border border-border p-2 [overflow-wrap:anywhere]" key={`${image.file_id}:${index}`}>
        <MediaThumbnail file={{id:String(image.file_id),original_filename:typeof image.alt_text==='string'&&image.alt_text||`Ảnh ${index+1}`,mime_type:'image/*'}} alt={typeof image.alt_text==='string'?image.alt_text:`Ảnh ${index+1}`} className="h-28 w-full"/><p className="mt-2 font-medium">Ảnh {index+1}</p>{Boolean(image.alt_text)&&<p>Mô tả: {text(image.alt_text)}</p>}
        <p>{image.product_variant_id?<Link className="text-primary underline" href={`/product-variants/${encodeURIComponent(String(image.product_variant_id))}`}>Xem biến thể gắn ảnh</Link>:'Ảnh chung của sản phẩm'}</p>
      </li>)}</ol>{!(images as Record<string,unknown>[]).length&&<p>Không có ảnh.</p>}</div>)}</div>
    </section>;
  }
  return <section className="my-3 space-y-3" aria-label={metadata?'Đối chiếu nội dung biến thể':highlight?'Đối chiếu thông số nổi bật':'Đối chiếu thông số biến thể'}>
    <p className="text-sm font-medium [overflow-wrap:anywhere]">{variant.id?`Model hãng: ${String(variant.model_code||variant.variant_name||'Chưa có mã model')}`:`Phạm vi chung: ${text(group.name)}`}</p>
    <p className="text-sm text-muted-foreground">{metadata?'Sửa nội dung biến thể':highlight?edit.kind==='highlight.create'?'Thêm thông số nổi bật':edit.kind==='highlight.archive'?'Lưu trữ thông số nổi bật':edit.kind==='highlight.reorder'?'Sắp xếp thông số nổi bật':'Sửa thông số nổi bật':edit.kind==='attribute.create'?'Thêm thông số':edit.kind==='attribute.archive'?`Lưu trữ thông số ${String(previous.attribute_name||'')}`:'Sửa thông số'}</p>
    {highlight&&Boolean(values.source_type)&&<p className="text-sm text-muted-foreground">Nguồn: {sourceLabels[String(values.source_type)]||'Chưa xác định'}{edit.source_fingerprint?' · Có kiểm tra phiên bản nguồn khi công bố':''}</p>}
    {metadata&&values.image_file_id===null&&<p className="text-sm text-muted-foreground">Gỡ ảnh đầu tiên; các ảnh còn lại tiếp tục được giữ.</p>}
    {entries.length?<dl className="divide-y divide-border text-sm">{entries.map(([key,before,after])=><div className="space-y-2 py-3" key={String(key)}>
      <dt className="font-semibold">{fieldLabels[String(key)]||'Thông số'}</dt>
      <dd className="grid min-w-0 gap-3 sm:grid-cols-2">
        <div className="min-w-0"><p className="mb-1 text-xs text-muted-foreground">Hiện tại</p><p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{text(before)}</p></div>
        <div className="min-w-0"><p className="mb-1 text-xs text-muted-foreground">Sau khi áp dụng</p><p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{text(after)}</p></div>
      </dd>
    </div>)}</dl>:<p className="text-sm text-amber-900">Loại thay đổi này cần được hỗ trợ trước khi công bố.</p>}
  </section>;
}

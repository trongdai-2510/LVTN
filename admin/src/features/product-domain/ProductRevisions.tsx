'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';
import { FormFeedback } from '@/components/form/FormFeedback';
import { apiClient } from '@/lib/api-client';
import {useAuthState} from '@/features/auth/useAuthState';
import {MediaThumbnail} from '@/features/mediaAssistant/MediaThumbnail';
import {ImportRevisionDiff} from './ImportRevisionDiff';
import {canPublishProductRevisions} from './productRevisionActions';

interface Revision {
  id: string; author_name: string | null; is_stale: boolean; status: 'pending_review' | 'published' | 'rejected';
  base_snapshot: Record<string, unknown>; patch: Record<string, unknown>;
  submitted_at: string; decided_at: string | null; review_reason: string | null;
}
const labels: Record<string, string> = { name: 'Tên sản phẩm', slug: 'Đường dẫn', category_id: 'Danh mục', brand_id: 'Thương hiệu', short_description: 'Mô tả ngắn', detailed_description: 'Mô tả chi tiết', thumbnail_file_id: 'Ảnh đại diện', seo_title: 'Tiêu đề SEO', seo_description: 'Mô tả SEO', seo_og_image_file_id: 'Ảnh chia sẻ', status: 'Trạng thái hoạt động', sort_order: 'Thứ tự' };
function text(value: unknown) { return value == null ? 'Chưa có' : String(value); }
export function ProductRevisions(props:Parameters<typeof ProductRevisionsContent>[0]){
  const auth=useAuthState();
  return <ProductRevisionsContent key={`${auth.user?.id??''}:${[...auth.permissions].sort().join(',')}`} {...props}/>;
}
function ProductRevisionsContent({ productId, refreshKey, canReview, canEdit, onChanged, onEdit }: {
  productId: string; refreshKey: string; canReview: boolean; canEdit: boolean;
  onChanged: () => Promise<void>; onEdit: (patch: Record<string, unknown>) => void;
}) {
  const auth = useAuthState();
  const reviewer = canPublishProductRevisions(auth.roles, auth.permissions);
  const [items, setItems] = useState<Revision[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [reason, setReason] = useState<Record<string, string>>({});
  const [decision, setDecision] = useState<{ id: string; action: 'publish' | 'reject' } | null>(null);
  const root = `/song-thanh/product-groups/${productId}/revisions`;
  useEffect(() => {
    let active = true;
    setLoading(true);
    apiClient.get<{ items: Revision[] }>(root).then((result) => { if (active) setItems(result.items); })
      .catch((cause) => { if (active) setError(cause); }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [root, refreshKey]);
  useEffect(() => {
    if (!loading && /^#revision-[0-9a-f-]{36}$/i.test(window.location.hash)) document.getElementById(window.location.hash.slice(1))?.scrollIntoView({ block: 'start' });
  }, [items, loading]);
  async function decide() {
    if (!decision || busy || decision.action === 'reject' && !reason[decision.id]?.trim()) return;
    setBusy(true); setError(null);
    try {
      await apiClient.post(`${root}/${decision.id}/decision`, { decision: decision.action, reason: reason[decision.id] || undefined });
      setItems((await apiClient.get<{ items: Revision[] }>(root)).items);
      await onChanged(); setDecision(null);
    } catch (cause) { setDecision(null); setError(cause); }
    finally { setBusy(false); }
  }
  return <Card className="my-5 p-5" role="region" aria-label="Bản sửa sản phẩm">
    <div className="flex flex-wrap items-center justify-between gap-3"><h2 className="text-base font-semibold">{reviewer ? 'Thay đổi chưa công bố' : 'Thay đổi chờ duyệt'}</h2>{reviewer && <Link className="inline-flex min-h-11 items-center text-sm font-medium text-primary hover:underline" href="/product-revisions">Công bố hàng loạt</Link>}</div>
    <FormFeedback error={error} context="module-action" />
    {loading && <p role="status">Đang tải bản sửa…</p>}
    {!loading && !items.length && <p className="mt-3 text-sm text-muted-foreground">Chưa có bản sửa được gửi.</p>}
    {items.map((item) => <details key={item.id} id={`revision-${item.id}`} className="mt-4 scroll-mt-24 rounded-sm border border-border p-3" open={item.status === 'pending_review'}>
      <summary className="cursor-pointer text-sm font-semibold">{item.status === 'pending_review' ? reviewer ? 'Chưa công bố' : 'Thay đổi chờ duyệt' : item.status === 'published' ? 'Đã công bố bản sửa' : 'Đã bỏ thay đổi này'} · {new Date(item.submitted_at).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' })}</summary>
      <p className="my-2 text-xs text-muted-foreground">Tác giả: {item.author_name || 'Chưa có tên hiển thị'}</p>
      {item.is_stale && <div className="my-3 space-y-2 rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900"><p>Bản đang công bố đã thay đổi. Đối chiếu lại trước khi công bố bản sửa này.</p>{canEdit && (item.patch.child_edit ? <Link className="inline-flex min-h-11 items-center font-semibold underline" href={typeof object(item.patch.child_edit).variant_id === 'string' ? `/product-variants/${object(item.patch.child_edit).variant_id}` : `/product-groups/${productId}`}>Mở nội dung hiện tại để chỉnh lại</Link> : item.patch.import_edit ? <Link className="inline-flex min-h-11 items-center font-semibold underline" href="/import">Mở lô nhập để đối chiếu</Link> : <Button type="button" variant="secondary" onClick={() => onEdit(item.patch)}>Mở thay đổi để chỉnh lại</Button>)}</div>}
      {item.patch.import_edit?<ImportRevisionDiff patch={item.patch.import_edit} base={item.base_snapshot}/>:item.patch.child_edit?<ChildRevisionDiff revision={item}/>:<div className="overflow-x-auto"><table className="w-full min-w-[480px] text-left text-sm"><thead><tr><th className="p-2">Trường</th><th className="p-2">Bản đang công bố lúc gửi</th><th className="p-2">Bản sửa đề xuất</th></tr></thead><tbody>{Object.entries(item.patch).map(([field, value]) => <tr key={field} className="border-t border-border"><th className="p-2 align-top">{labels[field] ?? field}</th><td className="max-w-sm p-2 align-top"><pre className="max-h-40 overflow-auto whitespace-pre-wrap break-words font-sans">{text(item.base_snapshot[field])}</pre></td><td className="max-w-sm p-2 align-top"><pre className="max-h-40 overflow-auto whitespace-pre-wrap break-words font-sans">{text(value)}</pre></td></tr>)}</tbody></table></div>}
      {item.review_reason && <p className="mt-2 text-sm">Lý do: {item.review_reason}</p>}
      {item.status === 'rejected' && canEdit && (item.patch.import_edit?<p className="mt-3 text-sm text-muted-foreground">Mở lô nhập nguồn để đối chiếu lại với dữ liệu hiện tại và tạo bản sửa mới.</p>:item.patch.child_edit?<Link className="mt-3 inline-block text-sm font-medium text-primary hover:underline" href={`/product-groups/${encodeURIComponent(productId)}${object(item.patch.child_edit).kind==='gallery.replace'?'':'?view=variants'}`}>{object(item.patch.child_edit).kind==='gallery.replace'?'Mở sản phẩm để chỉnh lại thư viện ảnh':'Mở biến thể để chỉnh lại thông số'}</Link>:<Button type="button" variant="secondary" className="mt-3" onClick={() => onEdit(item.patch)}>Sửa và gửi lại thay đổi</Button>)}
      {item.status === 'pending_review' && canReview && <div className="mt-3 space-y-3">
        <div className="flex flex-wrap gap-2"><Button type="button" disabled={busy || item.is_stale} onClick={() => setDecision({ id: item.id, action: 'publish' })}>Đưa thay đổi lên website</Button><Button type="button" variant="secondary" disabled={busy} onClick={() => setDecision({ id: item.id, action: 'reject' })}>Bỏ bản thay đổi này</Button></div>
      </div>}
    </details>)}
    <Modal open={!!decision} title={decision?.action === 'publish' ? 'Công bố bản sửa đã xem?' : 'Bỏ bản thay đổi này?'} closeDisabled={busy} onClose={() => setDecision(null)}>
      {decision?.action === 'reject' ? <div><p className="mb-4 text-sm text-muted-foreground">Chỉ bỏ bản thay đổi đang đề xuất. Nội dung hiện có trên website được giữ nguyên. Bạn có thể chỉnh và gửi lại sau.</p><label className="block text-sm font-medium">Vì sao bỏ thay đổi này?<textarea required className="mt-2 block w-full rounded-md border border-border bg-panel p-3 font-normal" rows={3} maxLength={2000} value={reason[decision.id] ?? ''} onChange={(event) => setReason((current) => ({ ...current, [decision.id]: event.target.value }))}/></label></div> : <p className="text-sm text-muted-foreground">Thay đổi sẽ hiển thị trên website ngay sau khi công bố.</p>}
      <div className="mt-5 flex justify-end gap-2"><Button type="button" variant="secondary" disabled={busy} onClick={() => setDecision(null)}>Hủy</Button><Button type="button" disabled={busy || decision?.action === 'reject' && !reason[decision.id]?.trim()} onClick={() => void decide()}>{decision?.action === 'publish' ? 'Xác nhận công bố bản sửa' : 'Bỏ thay đổi'}</Button></div>
    </Modal>
  </Card>;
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
      <div className="grid min-w-0 gap-4 sm:grid-cols-2">{[["Bản công bố lúc gửi",prior],["Thay đổi đề xuất",proposed]].map(([title,images])=><div className="min-w-0" key={String(title)}><h3 className="mb-2 font-semibold">{String(title)} · {(images as Record<string,unknown>[]).length} ảnh</h3><ol className="space-y-3">{(images as Record<string,unknown>[]).map((image,index)=><li className="rounded-sm border border-border p-2 [overflow-wrap:anywhere]" key={`${image.file_id}:${index}`}>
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
        <div className="min-w-0"><p className="mb-1 text-xs text-muted-foreground">Bản công bố lúc gửi</p><p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{text(before)}</p></div>
        <div className="min-w-0"><p className="mb-1 text-xs text-muted-foreground">Thay đổi đề xuất</p><p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{text(after)}</p></div>
      </dd>
    </div>)}</dl>:<p className="text-sm text-amber-900">Loại thay đổi này cần được hỗ trợ trước khi công bố.</p>}
  </section>;
}

'use client';
import Image from 'next/image';
import Link from 'next/link';
import {Fragment,useEffect,useRef,useState} from 'react';
import {useSiteShell} from '@/features/site-shell/SiteShellProvider';
import {getPublicProductGroups} from '@/lib/api/public-product-groups';
import {resolvePublicFileSource} from '@/lib/public-file';
import type {PublicProductGroupListItem} from '@/types/contracts/public-product-groups';
import {useComparison} from './ComparisonProvider';
import {comparisonKey} from './comparisonState';
export function ComparisonPage(){
  const comparison=useComparison(),{openQuoteRequest}=useSiteShell();
  const [differences,setDifferences]=useState(false),[query,setQuery]=useState(''),[found,setFound]=useState<PublicProductGroupListItem[]>([]),[searching,setSearching]=useState(false),[searchError,setSearchError]=useState(''),[replaceKey,setReplaceKey]=useState<string|undefined>();
  const searchInput=useRef<HTMLInputElement>(null),generation=useRef(0);
  useEffect(()=>{comparison.refresh();return()=>{generation.current++;};},[comparison.refresh]);
  async function search(){
    const current=++generation.current;if(query.trim().length<2){setFound([]);setSearchError('Nhập ít nhất hai ký tự tên hoặc mã để tìm sản phẩm.');return;}setSearching(true);setSearchError('');
    try{const response=await getPublicProductGroups({q:query.trim(),include_facets:false,page_size:6},{signal:AbortSignal.timeout(15000)});if(current===generation.current)setFound(response.items);}
    catch(error){if(current===generation.current){setFound([]);setSearchError(error instanceof Error?error.message:'Không tìm được sản phẩm. Hãy thử lại.');}}
    finally{if(current===generation.current)setSearching(false);}
  }
  const items=comparison.result?.items??[],rows=(comparison.result?.rows??[]).filter(row=>!differences||row.different);
  return <section className="mx-auto max-w-7xl space-y-6 px-3 py-7 text-secondary sm:px-6">
    <nav aria-label="Đường dẫn" className="flex flex-wrap gap-2 text-sm text-body"><Link href="/">Trang chủ</Link><span>/</span><Link href="/san-pham">Sản phẩm</Link><span>/</span><span>So sánh</span></nav>
    <div className="flex flex-wrap items-start justify-between gap-3"><div><h1 className="text-2xl font-semibold sm:text-3xl">So sánh theo model</h1><p className="mt-2 max-w-3xl text-sm text-body">Đặt tối đa ba cấu hình cạnh nhau. Bảng giữ mọi thông số có dữ liệu; ô trống là nơi chưa có giá trị công bố.</p></div>{comparison.references.length?<button type="button" className="min-h-11 px-2 text-sm font-semibold text-primaryStrong" onClick={comparison.clear}>Xóa danh sách so sánh</button>:null}</div>
    <form className="space-y-3 rounded-xl border border-borderSoft bg-white p-4" onSubmit={event=>{event.preventDefault();void search();}}>
      <div className="flex flex-wrap items-end gap-3"><label className="min-w-0 flex-1 text-sm">{replaceKey?'Tìm sản phẩm thay cho lựa chọn đang chọn':'Thêm sản phẩm vào so sánh'}<input ref={searchInput} className="mt-1 block min-h-11 w-full rounded-lg border border-borderSoft px-3" value={query} maxLength={200} onChange={event=>setQuery(event.target.value)}/></label><button type="submit" disabled={searching} className="min-h-11 rounded-lg bg-primary px-4 text-sm font-semibold text-white disabled:opacity-50">{searching?'Đang tìm…':'Tìm sản phẩm'}</button>{replaceKey?<button type="button" className="min-h-11 text-sm text-primaryStrong" onClick={()=>setReplaceKey(undefined)}>Hủy thay</button>:null}</div>
      {searchError?<p role="alert" className="text-sm text-red-700">{searchError}</p>:null}
      {found.length?<ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">{found.map(group=><li key={group.id}><button type="button" className="min-h-11 w-full rounded-lg border border-borderSoft p-3 text-left hover:bg-subtle focus-visible:outline-2 focus-visible:outline-primary" onClick={()=>comparison.chooseGroup(group,replaceKey)}><span className="block break-words text-sm font-semibold [overflow-wrap:anywhere]">{group.name}</span><span className="mt-1 block text-xs text-body">{group.brand_name??''} · Chọn model</span></button></li>)}</ul>:query&&!searching&&!searchError?<p className="text-sm text-body">Tìm kiếm để chọn sản phẩm công khai. Nếu không có kết quả, đổi tên hoặc mã.</p>:null}
    </form>
    {comparison.notice?<p role="status" className="text-sm text-primaryStrong">{comparison.notice}</p>:null}
    {comparison.error?<div role="alert" aria-label="Không tải được so sánh" className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-800">{comparison.error}<button type="button" className="ml-2 min-h-11 underline" onClick={comparison.refresh}>Thử tải lại</button></div>:null}
    {comparison.loading?<p role="status" className="text-sm text-body">Đang đối chiếu dữ liệu công khai hiện tại…</p>:null}
    {comparison.result?.cross_category_warning?<p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">{comparison.result.cross_category_warning}</p>:null}
    {comparison.result?.notice?<p className="text-sm text-amber-900">{comparison.result.notice}</p>:null}
    {items.length?<>
      <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" checked={differences} onChange={event=>setDifferences(event.target.checked)}/>Chỉ xem khác biệt</label>
      <p className="text-xs text-body sm:hidden">Vuốt ngang bảng để xem đủ các model.</p>
      <div className="max-h-[78dvh] overflow-auto rounded-xl border border-borderSoft bg-white" role="region" aria-label="Bảng so sánh thông số" tabIndex={0}>
        <table className="w-full table-fixed border-collapse text-left text-sm" style={{minWidth:150+items.length*245}}>
          <caption className="sr-only">Thông tin và thông số của các model đã chọn; ô thiếu dữ liệu để trống.</caption>
          <colgroup><col style={{width:150}}/>{items.map(item=><col key={comparisonKey(item)} style={{width:245}}/>)}</colgroup>
          <thead className="sticky top-0 z-20 bg-white"><tr><th scope="col" className="sticky left-0 z-30 border-b border-r border-borderSoft bg-subtle p-3 align-top">Thông tin / Thông số</th>{items.map(item=>{const image=resolvePublicFileSource(item.thumbnail_file);return <th key={comparisonKey(item)} scope="col" className="border-b border-r border-borderSoft p-3 align-top font-normal"><div className="space-y-2">{image?<Image src={image} alt={item.name} width={120} height={100} className="mx-auto h-24 w-32 object-contain"/>:null}<p className="break-words font-semibold [overflow-wrap:anywhere]">{item.name}</p>{item.model_code?<p className="break-words font-semibold text-primaryStrong [overflow-wrap:anywhere]">{item.model_code}</p>:<p className="text-xs text-body">{item.scope_label}</p>}<p className="text-xs text-body">{item.brand_name??''}</p><div className="flex flex-wrap gap-3"><button type="button" className="min-h-11 text-sm font-semibold text-primaryStrong" onClick={()=>{setReplaceKey(comparisonKey(item));searchInput.current?.focus();searchInput.current?.scrollIntoView({block:'center',behavior:'instant'});}}>Thay model</button><button type="button" className="min-h-11 text-sm text-primaryStrong" aria-label={`Xóa ${item.model_code??item.name} khỏi so sánh`} onClick={()=>comparison.remove(comparisonKey(item))}>Xóa</button></div></div></th>;})}</tr></thead>
          <tbody>{rows.map((row,rowIndex)=><Fragment key={row.key}>{rowIndex===0||rows[rowIndex-1].section!==row.section?<tr><th colSpan={items.length+1} scope="colgroup" className="border-b border-borderSoft bg-primarySoft px-3 py-2 font-semibold">{row.section}</th></tr>:null}<tr><th scope="row" className="sticky left-0 z-10 break-words border-b border-r border-borderSoft bg-subtle p-3 align-top font-medium [overflow-wrap:anywhere]">{row.label}</th>{row.cells.map((cell,index)=><td key={index} className="break-words border-b border-r border-borderSoft p-3 align-top [overflow-wrap:anywhere]">{cell.text?<><span>{cell.text}</span>{cell.conflict?<p className="mt-1 text-xs text-amber-800">Nguồn có khác biệt; cần kiểm tra.</p>:null}<details className="mt-2 text-xs text-body"><summary className="cursor-pointer">Xem giá trị gốc</summary><ul className="mt-1 space-y-1">{cell.sources.map(source=><li key={source.kind+source.id}>{source.label}: {source.value}</li>)}</ul></details></>:null}</td>)}</tr></Fragment>)}</tbody>
          <tfoot><tr><th className="sticky left-0 z-10 border-r border-borderSoft bg-subtle p-3 text-sm font-medium" scope="row">Thao tác</th>{items.map(item=><td key={comparisonKey(item)} className="border-r border-borderSoft p-3 align-top"><div className="flex flex-col items-start gap-2"><Link className="inline-flex min-h-11 items-center text-primaryStrong underline" href={`/san-pham/${encodeURIComponent(item.slug)}${item.product_variant_id?'?variant='+item.product_variant_id:''}`}>Xem đúng cấu hình</Link><button type="button" className="min-h-11 rounded-lg bg-primary px-3 text-sm font-semibold text-white" onClick={()=>openQuoteRequest({product_group_id:item.product_group_id,...(item.product_variant_id?{product_variant_id:item.product_variant_id}:{}),product_name:item.name,variant_name:item.model_code??item.variant_name??undefined,request_kind:'quote',quantity:1})}>Yêu cầu báo giá</button></div></td>)}</tr></tfoot>
        </table>
      </div>
      {!rows.length?<p className="text-sm text-body">{differences?'Không có khác biệt trong các thông số hiện có.':'Các lựa chọn chưa có thông số công bố để đưa vào bảng.'}</p>:null}
      <p className="text-sm text-body">Bảng dùng thông tin công bố, không chứng nhận các thiết bị tương đương hoặc phù hợp tuyệt đối với công trình. Kiểm tra datasheet và điều kiện sử dụng trước khi quyết định.</p>
    </>:!comparison.loading&&!comparison.error?<p className="rounded-xl border border-dashed border-borderSoft p-7 text-center text-sm text-body">Chưa có model để so sánh. Chọn sản phẩm ở trên hoặc dùng thao tác So sánh khi duyệt catalog.</p>:null}
    <Link href="/san-pham/danh-sach" className="inline-flex min-h-11 items-center text-sm font-semibold text-primaryStrong underline">Tiếp tục xem catalog</Link>
  </section>;
}

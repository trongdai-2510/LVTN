'use client';
import Link from 'next/link';
import {useEffect,useRef,useState} from 'react';
import {useAuthState} from '@/features/auth/useAuthState';
import {apiClient} from '@/lib/api-client';
import {Button} from '@/components/ui/Button';
import {Input} from '@/components/ui/Input';
import {Select} from '@/components/ui/Select';
import {Modal} from '@/components/ui/Modal';
import {Field} from '@/components/form/Field';
import {ErrorMessagePanel} from '@/components/ui/ErrorMessagePanel';
import {RequestProductFilters,type ProductReportFilters} from './RequestProductFilters';
import {ReportRequestList,type ReportRequestRows} from './ReportRequestList';
import {reportNumber as number,reportDate,reportPeriod} from './reportPresentation';
import styles from './reports.module.css';

type Dimension='group'|'model'|'brand'|'category';
interface Filters extends ProductReportFilters{from:string;to:string;dimension:Dimension;category_level:string;sort:string}
interface ProductRow{id:string|null;label:string;model_code:string|null;view_count:number|null;quote_count:number|null}
interface Report{range:{from:string;to:string;timezone:string};as_of:string;capabilities:{quotes:boolean;models:boolean;brands:boolean;categories:boolean};totals:{view_count:number|null;quote_count:number|null;quotes_without_model:number|null};items:ProductRow[];pagination:{page:number;page_size:number;total:number};definitions:Record<string,string>}
const dimensions:Record<Dimension,string>={group:'Nhóm sản phẩm',model:'Model hãng',brand:'Thương hiệu',category:'Danh mục'};
function defaults():Filters{return{...reportPeriod(),dimension:'group',category_level:'root',sort:'views',product_group_id:'',brand_id:'',category_id:''};}
export function DashboardProductReport({refreshKey=0}:{refreshKey?:number}){
 const auth=useAuthState();if(!auth.user||!auth.permissions.includes('product_group.read'))return null;
 return <ProductReportPanel key={`${auth.user.id}:${auth.permissions.slice().sort().join('|')}`} permissions={auth.permissions} refreshKey={refreshKey}/>;
}
function ProductReportPanel({permissions,refreshKey}:{permissions:string[];refreshKey:number}){
 const[draft,setDraft]=useState<Filters>(defaults),[applied,setApplied]=useState<Filters>(defaults),[page,setPage]=useState(1),[retry,setRetry]=useState(0),[data,setData]=useState<Report|null>(null),[loading,setLoading]=useState(true),[error,setError]=useState<unknown>(null),[drill,setDrill]=useState<{label:string;filters:Record<string,string>}|null>(null),generation=useRef(0);
 useEffect(()=>{
  const current=++generation.current;setLoading(true);setData(null);setError(null);
  const query=new URLSearchParams({page:String(page)});for(const[key,value]of Object.entries(applied))if(value)query.set(key,value);
  void apiClient.get<Report>(`/song-thanh/dashboard/products-report?${query}`).then(value=>{if(current===generation.current)setData(value);}).catch(cause=>{if(current===generation.current)setError(cause);}).finally(()=>{if(current===generation.current)setLoading(false);});return()=>{generation.current++;};
 },[applied,page,retry,refreshKey]);
 function change<K extends keyof Filters>(key:K,value:Filters[K]){setDraft(previous=>({...previous,[key]:value,...(key==='dimension'&&value==='model'?{sort:'name'}:{})}));}
 function apply(value:Filters){setDraft(value);setApplied(value);setPage(1);setDrill(null);}
 function requests(row:ProductRow){
  if(!row.id)return;const filters:Record<string,string>={from:applied.from,to:applied.to,source:'quote'};
  for(const key of ['product_group_id','brand_id','category_id']as const)if(applied[key])filters[key]=applied[key];
  const key=applied.dimension==='model'?'product_variant_id':applied.dimension==='brand'?'brand_id':applied.dimension==='category'?'category_id':'product_group_id';
  if(!(key==='category_id'&&applied.category_level==='root'&&filters.category_id))filters[key]=row.id;
  setDrill({label:row.label,filters});
 }
 const maxViews=Math.max(1,...(data?.items.map(row=>row.view_count??0)??[])),maxQuotes=Math.max(1,...(data?.items.map(row=>row.quote_count??0)??[]));
 return <section aria-label="Báo cáo sản phẩm" className={styles.panel}>
  <header className={styles.header}><div><h2>Sản phẩm được quan tâm</h2><p>Lượt xem sản phẩm và yêu cầu báo giá trong kỳ</p></div><Button type="button" variant="secondary" disabled={loading} onClick={()=>{setDrill(null);setRetry(value=>value+1);}}>Làm mới báo cáo sản phẩm</Button></header>
  {data&&<>
   <div className={styles.meta}><span>{reportDate(data.range.from)} – {reportDate(data.range.to)} · Theo {dimensions[applied.dimension].toLocaleLowerCase('vi-VN')}</span><span>{number(data.pagination.total)} hàng dữ liệu</span></div>
   <dl className={styles.metrics} data-count="3" aria-label="Số chính của sản phẩm">
    <div className={styles.metric}><dt>Lượt xem sản phẩm</dt><dd className={data.totals.view_count===null?styles.unavailable:undefined}>{data.totals.view_count===null?'Chưa đo theo model':number(data.totals.view_count)}<small>{data.totals.view_count===null?'Lượt xem được ghi ở sản phẩm chung.':'Lượt xem đã ghi nhận trong kỳ'}</small></dd></div>
    <div className={styles.metric}><dt>Yêu cầu báo giá</dt><dd className={!data.capabilities.quotes?styles.unavailable:undefined}>{data.capabilities.quotes?number(data.totals.quote_count):'Chưa có quyền đọc báo giá'}<small>Mỗi yêu cầu được đếm một lần trong tổng</small></dd></div>
    <div className={styles.metric}><dt>Báo giá chưa rõ model</dt><dd>{data.capabilities.quotes?number(data.totals.quotes_without_model):'—'}<small>Có dòng chưa đối chiếu model; không cộng vào tổng báo giá</small></dd></div>
   </dl>
  </>}
  <div className={styles.presets} aria-label="Chọn kỳ báo cáo sản phẩm">{[7,30,90].map(days=><button type="button" key={days} disabled={loading} aria-pressed={applied.from===reportPeriod(days).from&&applied.to===reportPeriod(days).to} onClick={()=>apply({...applied,...reportPeriod(days)})}>{days} ngày</button>)}   <Field label="Nhóm số liệu sản phẩm"><Select value={draft.dimension} onChange={event=>{const dimension=event.target.value as Dimension;apply({...applied,dimension,sort:dimension==='model'?'name':applied.sort});}}>{(Object.keys(dimensions)as Dimension[]).filter(key=>key==='group'||key==='model'&&permissions.includes('product_variant.read')||key==='brand'&&permissions.includes('brand.read')||key==='category'&&permissions.includes('product_category.read')).map(key=><option key={key} value={key}>{dimensions[key]}</option>)}</Select></Field></div>
  <details className={styles.filterDisclosure}><summary>Chọn khoảng ngày và bộ lọc</summary>
  <form aria-label="Bộ lọc báo cáo sản phẩm" className={styles.filterBar} onSubmit={event=>{event.preventDefault();apply({...draft});}}>
   <Field label="Từ ngày sản phẩm"><Input type="date" required max={draft.to} value={draft.from} onChange={event=>change('from',event.target.value)}/></Field>
   <Field label="Đến ngày sản phẩm"><Input type="date" required min={draft.from} value={draft.to} onChange={event=>change('to',event.target.value)}/></Field>

   <Button type="submit" disabled={loading}>{loading?'Đang tổng hợp…':'Áp dụng bộ lọc sản phẩm'}</Button>
   <details className={styles.advanced}><summary>Sắp xếp và lọc theo sản phẩm</summary><div className={styles.advancedGrid}>
    <Field label="Sắp xếp số liệu sản phẩm"><Select value={draft.sort} onChange={event=>change('sort',event.target.value)}><option value="views" disabled={draft.dimension==='model'}>Lượt xem giảm dần</option>{permissions.includes('quote.read')&&<option value="quotes">Số báo giá giảm dần</option>}<option value="name">Tên / mã model</option></Select></Field>
    {draft.dimension==='category'&&<Field label="Cấp danh mục báo cáo"><Select value={draft.category_level} onChange={event=>change('category_level',event.target.value)}><option value="root">Cấp cha</option><option value="leaf">Cấp con</option></Select></Field>}
    <RequestProductFilters mode="products" value={draft} permissions={permissions} onChange={change}/>
   </div></details>
  </form>
  </details>
  {loading&&<p role="status" className={styles.empty}>Đang tổng hợp lượt xem và báo giá…</p>}{Boolean(error)&&<ErrorMessagePanel error={error} compact revealOnMount={false}/>}
  {data&&<>
   <section aria-label="Số liệu theo sản phẩm" className={styles.tableSurface}><header className={styles.tableHeading}><h3>Theo {dimensions[applied.dimension].toLocaleLowerCase('vi-VN')}</h3><p>Một báo giá có thể có nhiều sản phẩm; số của từng hàng không cộng thành tổng. Thanh thể hiện mức cao nhất trong trang, riêng mỗi cột.</p></header>
    <div className={styles.tableScroll} tabIndex={0} aria-label="Bảng lượt xem và báo giá theo sản phẩm"><table className={styles.table}><thead><tr><th>STT</th><th>{dimensions[applied.dimension]}</th><th className={styles.numeric}>Lượt xem</th><th className={styles.numeric}>Báo giá</th></tr></thead><tbody>{data.items.map((row,index)=><tr key={row.id??'unclassified'}>
     <td className="text-xs text-muted-foreground">{(page-1)*data.pagination.page_size+index+1}</td><td className={styles.nameCell}>{row.id?<Link href={`${applied.dimension==='model'?'/product-variants':applied.dimension==='brand'?'/brands':applied.dimension==='category'?'/product-categories':'/product-groups'}/${row.id}`}>{row.label}</Link>:<span>{row.label}</span>}{row.model_code&&row.model_code!==row.label&&<small>{row.model_code}</small>}</td>
     <td className={styles.numeric}>{number(row.view_count)}{row.view_count!==null&&<div aria-hidden="true" className={styles.miniBar}><i style={{width:`${100*row.view_count/maxViews}%`}}/></div>}</td>
     <td className={styles.numeric}>{data.capabilities.quotes&&row.id?<button type="button" aria-label={`Xem báo giá ${row.label}`} onClick={()=>requests(row)}>{number(row.quote_count)} ↗</button>:<span>{data.capabilities.quotes?number(row.quote_count):'—'}</span>}{row.quote_count!==null&&<div aria-hidden="true" className={styles.miniBar}><i style={{width:`${100*row.quote_count/maxQuotes}%`,background:'#a66b25'}}/></div>}</td>
    </tr>)}</tbody></table></div>{!data.items.length&&<p className={styles.empty}>Không có sản phẩm trong kỳ và bộ lọc này.</p>}
   </section>
   {data.pagination.total>data.pagination.page_size&&<nav aria-label="Trang số liệu sản phẩm" className={styles.pagination}><Button type="button" variant="secondary" disabled={loading||page<=1} onClick={()=>{setPage(value=>value-1);setDrill(null);}}>Sản phẩm trang trước</Button><span>Trang {page}/{Math.ceil(data.pagination.total/data.pagination.page_size)}</span><Button type="button" variant="secondary" disabled={loading||page*data.pagination.page_size>=data.pagination.total} onClick={()=>{setPage(value=>value+1);setDrill(null);}}>Sản phẩm trang sau</Button></nav>}
   <details className={styles.disclosure}><summary>Cách tính số liệu sản phẩm</summary><div className={styles.definitions}><p>Cập nhật {new Date(data.as_of).toLocaleString('vi-VN',{timeZone:'Asia/Ho_Chi_Minh'})} · Giờ Việt Nam.</p>{Object.values(data.definitions).map(value=><p key={value}>{value}</p>)}</div></details>
  </>}
  <Modal open={Boolean(drill&&data?.capabilities.quotes)} title={`Báo giá · ${drill?.label??''}`} onClose={()=>setDrill(null)} panelClassName="max-w-4xl" bodyClassName="p-4 sm:p-6">{drill&&data?.capabilities.quotes&&<ProductQuoteDrilldown key={JSON.stringify(drill)} label={drill.label} filters={drill.filters}/>}</Modal>
 </section>;
}
function ProductQuoteDrilldown({label,filters}:{label:string;filters:Record<string,string>}){
 const[page,setPage]=useState(1),[data,setData]=useState<ReportRequestRows|null>(null),[loading,setLoading]=useState(true),[error,setError]=useState<unknown>(null),[retry,setRetry]=useState(0);
 useEffect(()=>{let active=true;setLoading(true);setData(null);setError(null);void apiClient.get<ReportRequestRows>(`/song-thanh/dashboard/requests-report?${new URLSearchParams({...filters,page:String(page)})}`).then(value=>{if(active)setData(value);}).catch(cause=>{if(active)setError(cause);}).finally(()=>{if(active)setLoading(false);});return()=>{active=false;};},[filters,page,retry]);
 return <section aria-label="Báo giá khớp sản phẩm" className={styles.panel}><p className="text-sm text-muted-foreground">Các yêu cầu có {label} trong kỳ đã chọn.</p>{loading&&<p role="status" className={styles.empty}>Đang đọc yêu cầu…</p>}{Boolean(error)&&<><ErrorMessagePanel error={error} compact revealOnMount={false}/><Button type="button" variant="secondary" onClick={()=>setRetry(value=>value+1)}>Thử lại danh sách báo giá</Button></>}{data&&<ReportRequestList data={data} loading={loading} onPage={setPage}/>}</section>;
}

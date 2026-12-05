'use client';
import {ReportRequestList} from './ReportRequestList';
import {useEffect,useRef,useState} from 'react';
import {useAuthState} from '@/features/auth/useAuthState';
import {apiClient} from '@/lib/api-client';
import {Button} from '@/components/ui/Button';
import {Input} from '@/components/ui/Input';
import {Select} from '@/components/ui/Select';
import {Field} from '@/components/form/Field';
import {ErrorMessagePanel} from '@/components/ui/ErrorMessagePanel';
import {RequestProductFilters,type ProductReportFilters} from './RequestProductFilters';

type Source='contact'|'quote';
interface Timing{average_minutes:number|null;measured:number;missing:number;}
interface Report{capabilities:Source[];assignee_options:Array<{id:number;name:string}>;assignee_options_truncated:boolean;range:{from:string;to:string;timezone:string};as_of:string;modules:Array<{source:Source;total:number;statuses:Record<string,number>;timings:Record<string,Timing>}>;series:Array<{day:string;contact:number;quote:number}>;items:Array<{id:string;source:Source;title:string;status:string;assignee_name:string|null;created_at:string;first_assignment_at:string|null;first_handling_at:string|null;first_completion_at:string|null;route:string}>;pagination:{page:number;page_size:number;total:number};definitions:Record<string,string>;}
interface Filters extends ProductReportFilters{from:string;to:string;source:string;status:string;assigned_to:string;deleted_scope:string;}
const sourceName={contact:'Liên hệ / tư vấn',quote:'Yêu cầu báo giá'},statusName:Record<string,string>={new:'Mới',in_progress:'Đang xử lý',done:'Đã hoàn tất xử lý',spam:'Spam',invalid:'Không hợp lệ'};
const timingName:Record<string,string>={assignment:'Đến phân công đầu tiên',first_handling:'Đến xử lý đầu tiên đã ghi',completion:'Đến hoàn tất đầu tiên'};
const count=(value:number)=>new Intl.NumberFormat('vi-VN').format(value);
const instant=(value:string|null)=>value?new Intl.DateTimeFormat('vi-VN',{dateStyle:'short',timeStyle:'short',timeZone:'Asia/Ho_Chi_Minh'}).format(new Date(value)):'Chưa có mốc đã ghi';
function defaults():Filters{const to=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Ho_Chi_Minh',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());return{from:new Date(Date.parse(to+'T00:00:00Z')-29*86400000).toISOString().slice(0,10),to,source:'',status:'',assigned_to:'',deleted_scope:'active',product_group_id:'',brand_id:'',category_id:''};}
export function DashboardRequestReport(){const auth=useAuthState();if(!auth.permissions.some(code=>['contact.read','quote.read'].includes(code)))return null;return <ReportDisclosure key={auth.user?.id} permissions={auth.permissions}/>;}
function ReportDisclosure({permissions}:{permissions:string[]}){
  const [opened,setOpened]=useState(0);
  return <details className="min-w-0 overflow-hidden rounded-lg border border-border bg-panel" onToggle={event=>{if(event.currentTarget.open)setOpened(value=>value+1);}}>
    <summary className="min-h-11 cursor-pointer px-4 py-4 text-sm sm:px-5"><span className="font-semibold">Phân tích liên hệ và báo giá</span><span className="mt-1 block text-xs leading-5 text-muted-foreground">Xem trạng thái, thời gian xử lý và danh sách theo bộ lọc.</span></summary>
    {opened>0&&<ReportPanel key={[...permissions].sort().join(',')} permissions={permissions} refreshKey={opened}/>}
  </details>;
}
function ReportPanel({permissions,refreshKey}:{permissions:string[];refreshKey:number}){
  const [draft,setDraft]=useState<Filters>(defaults),[applied,setApplied]=useState<Filters>(defaults),[page,setPage]=useState(1),[retry,setRetry]=useState(0),[data,setData]=useState<Report|null>(null),[options,setOptions]=useState<Report['assignee_options']>([]),[loading,setLoading]=useState(true),[error,setError]=useState<unknown>(null),generation=useRef(0);
  useEffect(()=>{const version=++generation.current;setLoading(true);setData(null);setError(null);const query=new URLSearchParams({page:String(page)});for(const[key,value]of Object.entries(applied))if(value)query.set(key,value);apiClient.get<Report>(`/song-thanh/dashboard/requests-report?${query}`).then(result=>{if(version!==generation.current)return;setData(result);setOptions(result.assignee_options);}).catch(cause=>{if(version===generation.current)setError(cause);}).finally(()=>{if(version===generation.current)setLoading(false);});return()=>{generation.current++;};},[applied,page,retry,refreshKey]);
  function filter(key:keyof Filters,value:string){setDraft(current=>({...current,[key]:value}));}
  const productSelected=Boolean(draft.product_group_id||draft.brand_id||draft.category_id);
  function drill(source:Source,status:string){const next={...applied,source,status};setDraft(next);setApplied(next);setPage(1);}
  return <section className="min-w-0 border-t border-border p-4 sm:p-5" aria-label="Báo cáo xử lý liên hệ và báo giá">
    <div className="flex flex-wrap items-start justify-between gap-3"><div><h2 className="text-base font-semibold">Xử lý liên hệ và báo giá</h2><p className="mt-1 max-w-3xl text-sm leading-6 text-muted-foreground">Theo dõi yêu cầu thực tế và những mốc đã ghi nhận. Hoàn tất xử lý không đồng nghĩa đã bán hàng.</p></div><Button type="button" variant="secondary" disabled={loading} onClick={()=>setRetry(value=>value+1)}>Làm mới báo cáo</Button></div>
    <form aria-label="Bộ lọc báo cáo yêu cầu" className="mt-4 grid min-w-0 gap-3 sm:grid-cols-2 lg:grid-cols-3" onSubmit={event=>{event.preventDefault();setApplied({...draft});setPage(1);}}>
      <Field label="Từ ngày tạo"><Input type="date" required value={draft.from} onChange={event=>filter('from',event.target.value)}/></Field><Field label="Đến ngày tạo"><Input type="date" required value={draft.to} onChange={event=>filter('to',event.target.value)}/></Field>
      <Field label="Nguồn báo cáo"><Select value={draft.source} onChange={event=>filter('source',event.target.value)}><option value="" disabled={productSelected}>Tất cả nguồn được phép</option>{(['contact','quote']as const).filter(source=>permissions.includes(`${source}.read`)).map(source=><option key={source} value={source} disabled={source==='contact'&&productSelected}>{sourceName[source]}</option>)}</Select></Field>
      <Field label="Trạng thái hiện tại"><Select value={draft.status} onChange={event=>filter('status',event.target.value)}><option value="">Tất cả trạng thái</option>{Object.entries(statusName).map(([value,label])=><option key={value} value={value}>{label}</option>)}</Select></Field>
      <Field label="Người phụ trách hiện tại"><Select value={draft.assigned_to} onChange={event=>filter('assigned_to',event.target.value)}><option value="">Tất cả người phụ trách</option>{options.map(option=><option key={option.id} value={option.id}>{option.name}</option>)}</Select></Field>
      <Field label="Phạm vi lưu trữ"><Select value={draft.deleted_scope} onChange={event=>filter('deleted_scope',event.target.value)}><option value="active">Chưa lưu trữ</option><option value="deleted">Đã lưu trữ</option><option value="all">Cả hai</option></Select></Field>
      <RequestProductFilters value={draft} permissions={permissions} onChange={(key,id)=>setDraft(current=>({...current,[key]:id,...(id?{source:'quote'}:{})}))}/>
      <div className="flex flex-wrap gap-2 sm:col-span-2 lg:col-span-3"><Button type="submit" disabled={loading}>{loading?'Đang tổng hợp…':'Áp dụng bộ lọc'}</Button><Button type="button" variant="ghost" disabled={loading} onClick={()=>{const next=defaults();setDraft(next);setApplied(next);setPage(1);}}>Về 30 ngày gần nhất</Button></div>
    </form>
    {loading&&<p role="status" className="mt-4 text-sm text-muted-foreground">Đang tổng hợp từ nguồn được cấp quyền…</p>}{Boolean(error)&&<div className="mt-4"><ErrorMessagePanel error={error} compact revealOnMount={false}/></div>}
    {data&&<div className="mt-5 space-y-5"><p className="text-xs leading-5 text-muted-foreground">Ngày tạo từ {data.range.from} đến {data.range.to} · Giờ Việt Nam · Đọc lúc {instant(data.as_of)}. Trạng thái/người phụ trách là hiện tại.</p>
      <div className="grid min-w-0 gap-4 lg:grid-cols-2">{data.modules.map(module=><section key={module.source} aria-label={`Tổng hợp ${sourceName[module.source]}`} className="min-w-0 rounded-md border border-border p-4"><h3 className="text-sm font-semibold">{sourceName[module.source]}</h3><p className="mt-2 text-3xl font-semibold tabular-nums">{count(module.total)} <span className="text-sm font-normal text-muted-foreground">yêu cầu</span></p><div className="mt-3 flex flex-wrap gap-2">{Object.entries(statusName).map(([status,label])=><button type="button" key={status} onClick={()=>drill(module.source,status)} className="min-h-11 rounded-sm border border-border px-3 py-2 text-left text-xs hover:bg-muted focus-visible:outline-2 focus-visible:outline-primary">{label}: <strong>{count(module.statuses[status]??0)}</strong></button>)}</div><dl className="mt-4 divide-y divide-border">{Object.entries(timingName).map(([key,label])=>{const timing=module.timings[key];return <div key={key} className="py-3"><dt className="text-sm font-medium">{label}</dt><dd className="mt-1 text-sm">{timing.average_minutes===null?'Dữ liệu chưa đủ để tính':`${count(timing.average_minutes)} phút trung bình`}<span className="mt-1 block text-xs text-muted-foreground">{count(timing.measured)} yêu cầu có mốc · {count(timing.missing)} yêu cầu thiếu mốc trong phạm vi quyền</span></dd></div>;})}</dl></section>)}</div>
      {!data.modules.length&&<p className="text-sm text-muted-foreground">Bạn chưa có quyền đọc nguồn phù hợp cho bộ lọc này.</p>}
      <DailySeries data={data}/>
      <ReportRequestList data={data} loading={loading} onPage={setPage}/>
      {data.assignee_options_truncated&&<p className="text-xs text-warning">Danh sách người phụ trách vượt giới hạn hiển thị; thu hẹp ngày hoặc nguồn báo cáo để chọn đầy đủ hơn.</p>}
      <details className="rounded-sm border border-border p-3 text-sm"><summary className="cursor-pointer font-medium">Cách tính và giới hạn số liệu</summary><div className="mt-3 space-y-2 text-xs leading-5 text-muted-foreground">{Object.values(data.definitions).map(text=><p key={text}>{text}</p>)}</div></details>
    </div>}
  </section>;
}
function DailySeries({data}:{data:Report}){
  const sources=data.modules.map(module=>module.source),max=Math.max(1,...data.series.flatMap(row=>sources.map(source=>row[source]))),colors={contact:'#145f9f',quote:'#b45c11'},width=600,height=130;
  if(!sources.length)return null;
  if(data.series.length===1)return <section aria-label="Yêu cầu theo ngày tạo" className="min-w-0 rounded-md border border-border p-3">
    <h3 className="text-sm font-semibold">Yêu cầu ngày {data.range.from}</h3>
    <dl className="mt-3 space-y-3">{sources.map(source=><div key={source} className="relative flex justify-between gap-3 pb-4 text-xs">
      <dt>{sourceName[source]}</dt>
      <dd className="font-semibold tabular-nums">{count(data.series[0][source])} yêu cầu
        <div aria-hidden="true" className="absolute inset-x-0 bottom-0 h-2 overflow-hidden rounded-sm bg-muted"><div className="h-full rounded-sm" style={{background:colors[source],width:`${data.series[0][source]/max*100}%`}}/></div>
      </dd>
    </div>)}</dl>
  </section>;
  return <section aria-label="Yêu cầu theo ngày tạo" className="min-w-0 rounded-md border border-border p-3"><h3 className="text-sm font-semibold">Yêu cầu theo ngày tạo</h3><div className="mt-2 flex flex-wrap gap-4 text-xs">{sources.map(source=><span key={source} className="inline-flex items-center gap-2"><span aria-hidden="true" className="h-2 w-4 rounded-sm" style={{background:colors[source]}}/>{sourceName[source]}</span>)}</div><svg viewBox={`0 0 ${width+40} ${height+40}`} role="img" aria-label={`Số yêu cầu mỗi ngày, thang từ 0 đến ${max}; bảng dữ liệu ở bên dưới.`} className="mt-3 w-full"><line x1="30" y1={height+10} x2={width+30} y2={height+10} stroke="#dce3ea"/><text x="0" y="18" fontSize="11" fill="#64748b">{max}</text><text x="8" y={height+10} fontSize="11" fill="#64748b">0</text>{sources.map(source=><polyline key={source} fill="none" stroke={colors[source]} strokeWidth="2" points={data.series.map((row,index)=>`${30+index*width/Math.max(1,data.series.length-1)},${height+10-row[source]/max*height}`).join(' ')}><title>{sourceName[source]}: số yêu cầu thực theo ngày tạo</title></polyline>)}<text x="30" y={height+30} fontSize="11" fill="#64748b">{data.range.from}</text><text x={width+30} y={height+30} textAnchor="end" fontSize="11" fill="#64748b">{data.range.to}</text></svg><details className="mt-2 text-xs"><summary className="min-h-8 cursor-pointer font-medium">Xem bảng số liệu theo ngày</summary><div className="mt-2 max-h-64 overflow-auto"><table className="w-full text-left"><caption className="sr-only">Số yêu cầu distinct theo ngày tạo tại Việt Nam</caption><thead><tr><th className="p-2">Ngày</th>{sources.map(source=><th className="p-2" key={source}>{sourceName[source]}</th>)}</tr></thead><tbody>{data.series.map(row=><tr key={row.day} className="border-t border-border"><th className="p-2 font-normal">{row.day}</th>{sources.map(source=><td className="p-2 tabular-nums" key={source}>{count(row[source])}</td>)}</tr>)}</tbody></table></div></details></section>;
}

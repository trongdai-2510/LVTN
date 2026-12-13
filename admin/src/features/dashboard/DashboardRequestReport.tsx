'use client';
import {useEffect,useRef,useState} from 'react';
import {useAuthState} from '@/features/auth/useAuthState';
import {apiClient} from '@/lib/api-client';
import {Button} from '@/components/ui/Button';
import {Input} from '@/components/ui/Input';
import {Select} from '@/components/ui/Select';
import {Field} from '@/components/form/Field';
import {ErrorMessagePanel} from '@/components/ui/ErrorMessagePanel';
import {ReportRequestList} from './ReportRequestList';
import {RequestProductFilters,type ProductReportFilters} from './RequestProductFilters';
import {reportNumber as count,reportDate,reportDuration,reportPeriod} from './reportPresentation';
import styles from './reports.module.css';

type Source='contact'|'quote';
interface Timing{average_minutes:number|null;measured:number;missing:number}
interface Report{capabilities:Source[];assignee_options:Array<{id:number;name:string}>;assignee_options_truncated:boolean;range:{from:string;to:string;timezone:string};as_of:string;modules:Array<{source:Source;total:number;statuses:Record<string,number>;timings:Record<string,Timing>}>;series:Array<{day:string;contact:number;quote:number}>;items:Array<{id:string;source:Source;title:string;status:string;assignee_name:string|null;created_at:string;first_assignment_at:string|null;first_handling_at:string|null;first_completion_at:string|null;route:string}>;pagination:{page:number;page_size:number;total:number};definitions:Record<string,string>}
interface Filters extends ProductReportFilters{from:string;to:string;source:string;status:string;assigned_to:string;deleted_scope:string}
const sourceName={contact:'Liên hệ / tư vấn',quote:'Yêu cầu báo giá'};
const statusName:Record<string,string>={new:'Mới',in_progress:'Đang xử lý',done:'Đã hoàn tất xử lý',spam:'Spam',invalid:'Không hợp lệ'};
const statusColors:Record<string,string>={new:'#64748b',in_progress:'#145f9f',done:'#32815a',spam:'#a8b2bf',invalid:'#be8143'};
const timingName:Record<string,string>={assignment:'Phân công lần đầu',first_handling:'Bắt đầu xử lý',completion:'Hoàn tất xử lý'};
function defaults():Filters{return{...reportPeriod(),source:'',status:'',assigned_to:'',deleted_scope:'active',product_group_id:'',brand_id:'',category_id:''};}

export function DashboardRequestReport({refreshKey=0}:{refreshKey?:number}){
 const auth=useAuthState();
 if(!auth.permissions.some(code=>['contact.read','quote.read'].includes(code)))return null;
 return <ReportPanel key={`${auth.user?.id}:${auth.permissions.slice().sort().join('|')}`} permissions={auth.permissions} refreshKey={refreshKey}/>;
}
function ReportPanel({permissions,refreshKey}:{permissions:string[];refreshKey:number}){
 const[draft,setDraft]=useState<Filters>(defaults),[applied,setApplied]=useState<Filters>(defaults),[page,setPage]=useState(1),[retry,setRetry]=useState(0),[data,setData]=useState<Report|null>(null),[options,setOptions]=useState<Report['assignee_options']>([]),[loading,setLoading]=useState(true),[error,setError]=useState<unknown>(null),[listOpen,setListOpen]=useState(false);
 const generation=useRef(0),list=useRef<HTMLDetailsElement>(null);
 useEffect(()=>{
  const version=++generation.current;setLoading(true);setData(null);setError(null);
  const query=new URLSearchParams({page:String(page)});for(const[key,value]of Object.entries(applied))if(value)query.set(key,value);
  void apiClient.get<Report>(`/song-thanh/dashboard/requests-report?${query}`).then(result=>{if(version===generation.current){setData(result);setOptions(result.assignee_options);}}).catch(cause=>{if(version===generation.current)setError(cause);}).finally(()=>{if(version===generation.current)setLoading(false);});
  return()=>{generation.current++;};
 },[applied,page,retry,refreshKey]);
 useEffect(()=>{if(data&&listOpen)list.current?.scrollIntoView({block:'start'});},[data,listOpen]);
 function filter(key:keyof Filters,value:string){setDraft(current=>({...current,[key]:value}));}
 function apply(next:Filters){setApplied(next);setDraft(next);setPage(1);}
 function drill(source:Source|'',status:string){apply({...applied,source,status});setListOpen(true);}
 const productSelected=Boolean(draft.product_group_id||draft.brand_id||draft.category_id);
 const total=data?.modules.reduce((sum,module)=>sum+module.total,0)??0;
 const statusTotal=(status:string)=>data?.modules.reduce((sum,module)=>sum+(module.statuses[status]??0),0)??0;
 const states=[{key:'',label:'Tổng yêu cầu',value:total},{key:'new',label:'Chờ tiếp nhận',value:statusTotal('new')},{key:'in_progress',label:'Đang xử lý',value:statusTotal('in_progress')},{key:'done',label:'Đã xử lý',value:statusTotal('done')}];
 return <section className={styles.panel} aria-label="Báo cáo xử lý liên hệ và báo giá">
  <header className={styles.header}><div><h2>Liên hệ &amp; báo giá</h2><p>Yêu cầu tạo trong kỳ · trạng thái xử lý hiện tại</p></div><Button type="button" variant="secondary" disabled={loading} onClick={()=>setRetry(value=>value+1)}>Làm mới báo cáo</Button></header>
  {data&&<>
   <div className={styles.meta}><span>{reportDate(data.range.from)} – {reportDate(data.range.to)}{applied.source?` · ${sourceName[applied.source as Source]}`:''}{applied.status?` · ${statusName[applied.status]}`:''} · {applied.deleted_scope==='active'?'Chưa lưu trữ':applied.deleted_scope==='deleted'?'Đã lưu trữ':'Gồm đã lưu trữ'}</span>{Boolean(applied.status||applied.source||applied.assigned_to||applied.product_group_id||applied.brand_id||applied.category_id)&&<button type="button" onClick={()=>apply({...defaults(),from:applied.from,to:applied.to})}>Xóa điều kiện lọc</button>}</div>
   <div className={styles.metrics} aria-label="Số chính của yêu cầu">{states.map(state=><button type="button" key={state.key} className={styles.metric} onClick={()=>drill(applied.source as Source|'',state.key)}><span>{state.label}</span><strong>{count(state.value)}</strong><small>Xem yêu cầu</small></button>)}</div>
  </>}
  <div className={styles.presets} aria-label="Chọn kỳ báo cáo yêu cầu">{[7,30,90].map(days=><button type="button" key={days} disabled={loading} aria-pressed={applied.from===reportPeriod(days).from&&applied.to===reportPeriod(days).to} onClick={()=>apply({...applied,...reportPeriod(days)})}>{days} ngày</button>)}</div>
  <details className={styles.filterDisclosure}><summary>Chọn khoảng ngày và bộ lọc</summary>
  <form className={styles.filterBar} aria-label="Bộ lọc báo cáo yêu cầu" onSubmit={event=>{event.preventDefault();apply({...draft});}}>
   <Field label="Từ ngày tạo"><Input type="date" required max={draft.to} value={draft.from} onChange={event=>filter('from',event.target.value)}/></Field>
   <Field label="Đến ngày tạo"><Input type="date" required min={draft.from} value={draft.to} onChange={event=>filter('to',event.target.value)}/></Field>
   <Button type="submit" disabled={loading}>{loading?'Đang tổng hợp…':'Áp dụng bộ lọc'}</Button>
   <details className={styles.advanced}><summary>Lọc nguồn, trạng thái và người phụ trách</summary><div className={styles.advancedGrid}>
    <Field label="Nguồn báo cáo"><Select value={draft.source} onChange={event=>filter('source',event.target.value)}><option value="" disabled={productSelected}>Tất cả nguồn được phép</option>{(['contact','quote']as const).filter(source=>permissions.includes(`${source}.read`)).map(source=><option key={source} value={source} disabled={source==='contact'&&productSelected}>{sourceName[source]}</option>)}</Select></Field>
    <Field label="Trạng thái hiện tại"><Select value={draft.status} onChange={event=>filter('status',event.target.value)}><option value="">Tất cả trạng thái</option>{Object.entries(statusName).map(([value,label])=><option key={value} value={value}>{label}</option>)}</Select></Field>
    <Field label="Người phụ trách hiện tại"><Select value={draft.assigned_to} onChange={event=>filter('assigned_to',event.target.value)}><option value="">Tất cả người phụ trách</option>{options.map(option=><option key={option.id} value={option.id}>{option.name}</option>)}</Select></Field>
    <Field label="Phạm vi lưu trữ"><Select value={draft.deleted_scope} onChange={event=>filter('deleted_scope',event.target.value)}><option value="active">Chưa lưu trữ</option><option value="deleted">Đã lưu trữ</option><option value="all">Cả hai</option></Select></Field>
    <RequestProductFilters value={draft} permissions={permissions} onChange={(key,id)=>setDraft(current=>({...current,[key]:id,...(id?{source:'quote'}:{})}))}/>
   </div></details>
  </form>
  </details>
  {loading&&<p role="status" className={styles.empty}>Đang tổng hợp yêu cầu…</p>}
  {Boolean(error)&&<ErrorMessagePanel error={error} compact revealOnMount={false}/>}
  {data&&<>
   {statusTotal('spam')+statusTotal('invalid')>0&&<p className={styles.countNote}>Tổng yêu cầu gồm {count(statusTotal('spam')+statusTotal('invalid'))} spam / không hợp lệ.</p>}
   <div className={styles.insight}><p><strong>{count(statusTotal('new'))}</strong> yêu cầu chưa tiếp nhận · <strong>{count(statusTotal('in_progress'))}</strong> đang xử lý</p><button type="button" onClick={()=>drill(applied.source as Source|'','new')}>Xem việc chờ tiếp nhận →</button></div>
   <div className={styles.visualGrid}>
    <DailySeries data={data}/>
    <section className={styles.surface} aria-label="Phân bố trạng thái yêu cầu"><h3>Đang ở bước nào?</h3><p>{count(total)} yêu cầu trong bộ lọc hiện tại</p><div className={styles.stack} aria-hidden="true">{Object.keys(statusName).map(status=><span key={status} style={{width:`${total?statusTotal(status)/total*100:0}%`,background:statusColors[status]}}/>)}</div><div className={styles.distribution}>{Object.entries(statusName).map(([status,label])=><div key={status}><button type="button" onClick={()=>drill(applied.source as Source|'',status)}>{label}</button><strong>{count(statusTotal(status))}</strong><small>{total?Math.round(statusTotal(status)/total*100):0}%</small></div>)}</div></section>
   </div>
   <section className={styles.tableSurface} aria-label="So sánh nguồn yêu cầu"><header className={styles.tableHeading}><h3>Liên hệ và báo giá</h3></header><div className={styles.tableScroll} tabIndex={0} aria-label="Bảng yêu cầu theo nguồn"><table className={styles.table}><thead><tr><th>Nguồn</th><th className={styles.numeric}>Tổng yêu cầu</th><th className={styles.numeric}>Chờ tiếp nhận</th><th className={styles.numeric}>Đang xử lý</th><th className={styles.numeric}>Đã xử lý</th></tr></thead><tbody>{data.modules.map(module=><tr key={module.source}><td><button type="button" onClick={()=>drill(module.source,'')}>{sourceName[module.source]}</button></td><td className={styles.numeric}>{count(module.total)}</td>{['new','in_progress','done'].map(status=><td key={status} className={styles.numeric}><button type="button" aria-label={`${sourceName[module.source]} · ${statusName[status]}: ${module.statuses[status]??0}`} onClick={()=>drill(module.source,status)}>{count(module.statuses[status]??0)}</button></td>)}</tr>)}</tbody></table></div></section>
   <details ref={list} open={listOpen} onToggle={event=>setListOpen(event.currentTarget.open)} className={styles.disclosure}><summary>Xem {count(data.pagination.total)} yêu cầu trong báo cáo</summary><ReportRequestList data={data} loading={loading} onPage={setPage}/></details>
   <details className={styles.disclosure}><summary>Thời gian phân công và xử lý</summary>{data.modules.map(module=><section key={module.source} className={styles.surface} aria-label={`Tổng hợp ${sourceName[module.source]}`}><h3>{sourceName[module.source]} · {count(module.total)} yêu cầu</h3><p>Trung bình từ lúc tạo đến mốc đầu tiên đã ghi nhận.</p><dl className={styles.timings}>{Object.entries(timingName).map(([key,label])=>{const timing=module.timings[key];return <div key={key}><dt>{label}</dt><dd>{reportDuration(timing.average_minutes)}<p>{count(timing.measured)} yêu cầu có mốc · {count(timing.missing)} chưa có mốc</p></dd></div>;})}</dl></section>)}</details>
   {data.assignee_options_truncated&&<p className={styles.empty}>Danh sách người phụ trách còn thiếu. Thu hẹp kỳ báo cáo để xem đầy đủ.</p>}
   <details className={styles.disclosure}><summary>Cách tính và thời điểm cập nhật</summary><div className={styles.definitions}><p>Cập nhật {new Date(data.as_of).toLocaleString('vi-VN',{timeZone:'Asia/Ho_Chi_Minh'})} · Giờ Việt Nam.</p>{Object.values(data.definitions).map(text=><p key={text}>{text}</p>)}</div></details>
  </>}
 </section>;
}
function DailySeries({data}:{data:Report}){
 const[active,setActive]=useState<number|null>(null);
 const sources=data.modules.map(module=>module.source),max=Math.ceil(Math.max(1,...data.series.flatMap(row=>sources.map(source=>row[source])))/4)*4,selected=Math.min(active??data.series.length-1,data.series.length-1),point=data.series[selected],colors={contact:'#145f9f',quote:'#b45c11'};
 if(!sources.length)return null;
 return <section className={styles.surface} aria-label="Yêu cầu theo ngày tạo"><h3>Khách gửi yêu cầu khi nào?</h3><div className={styles.legend}>{sources.map(source=><span key={source}><i style={{background:colors[source]}}/>{sourceName[source]}</span>)}</div>
  {point&&<div className={styles.chartReadout} aria-live="polite"><span>{reportDate(point.day)}</span><div>{sources.map(source=><span key={source}>{sourceName[source]} <b>{count(point[source])}</b></span>)}</div></div>}
  {data.series.length>1?<svg className={styles.trend} viewBox="0 0 640 200" role="img" tabIndex={0} aria-label="Yêu cầu theo ngày. Dùng phím trái hoặc phải để xem số của từng ngày." onPointerMove={event=>{const bounds=event.currentTarget.getBoundingClientRect(),relative=(event.clientX-bounds.left)/bounds.width*640;setActive(Math.max(0,Math.min(data.series.length-1,Math.round((relative-32)/580*(data.series.length-1)))));}} onKeyDown={event=>{if(['ArrowLeft','ArrowRight'].includes(event.key)){event.preventDefault();setActive(Math.max(0,Math.min(data.series.length-1,selected+(event.key==='ArrowRight'?1:-1))));}}}>
   {[0,1,2,3,4].map(tick=><g key={tick}><line x1="32" x2="612" y1={16+tick*35} y2={16+tick*35} stroke="#e4eaf0"/><text x="24" y={20+tick*35} textAnchor="end" fontSize="10" fill="#64748b">{Math.round(max*(4-tick)/4)}</text></g>)}
   {sources.map(source=><polyline key={source} fill="none" stroke={colors[source]} strokeWidth="2.5" points={data.series.map((row,index)=>`${32+index*580/(data.series.length-1)},${156-row[source]/max*140}`).join(' ')}/>)}
   {point&&<line x1={32+selected*580/(data.series.length-1)} x2={32+selected*580/(data.series.length-1)} y1="16" y2="156" stroke="#8a9db0" strokeDasharray="3 3"/>}
   <text x="32" y="188" fontSize="11" fill="#64748b">{reportDate(data.range.from)}</text><text x="612" y="188" textAnchor="end" fontSize="11" fill="#64748b">{reportDate(data.range.to)}</text>
  </svg>:<div className={styles.singleDay}>{sources.map(source=><div key={source}><span>{sourceName[source]}</span><strong>{count(point?.[source]??0)}</strong></div>)}</div>}
  <details className={styles.disclosure}><summary>Xem bảng số liệu theo ngày</summary><div className={styles.tableScroll} tabIndex={0} aria-label="Bảng số yêu cầu theo ngày"><table className={styles.table}><thead><tr><th>Ngày tạo</th>{sources.map(source=><th key={source}>{sourceName[source]}</th>)}</tr></thead><tbody>{data.series.map(row=><tr key={row.day}><td>{reportDate(row.day)}</td>{sources.map(source=><td key={source}>{count(row[source])}</td>)}</tr>)}</tbody></table></div></details>
 </section>;
}

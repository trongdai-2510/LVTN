'use client';
import Link from 'next/link';
import {useEffect,useRef,useState} from 'react';
import {useAuthState} from '@/features/auth/useAuthState';
import {Button} from '@/components/ui/Button';
import {Field} from '@/components/form/Field';
import {Select} from '@/components/ui/Select';
import {ErrorMessagePanel} from '@/components/ui/ErrorMessagePanel';
import {apiClient} from '@/lib/api-client';
import {canReadOperationsSource,sourceLabels,type WorkSource} from '@/features/operations/operations.types';
import {reportNumber as number} from './reportPresentation';
import styles from './reports.module.css';

const stateColumns=[['work_pending','Chờ xử lý'],['in_progress','Đang xử lý'],['blocked','Cần kiểm tra'],['done','Đã xong']]as const;
type StateKey=typeof stateColumns[number][0];
type Counts=Record<StateKey|'total'|'overdue'|'due_soon'|'without_deadline',number>;
interface Report{counts:Counts;capabilities:WorkSource[];by_source:Array<Counts&{source_module:WorkSource}>;by_assignee:Array<Counts&{source_module:'contact'|'quote';assigned_to:number|null;assignee_name:string|null}>;assignee_pagination:{page:number;page_size:number;total:number};as_of:string;definitions:Record<string,string>}
function workLink(source:WorkSource|undefined,state:StateKey|'all'|'due',deletedScope:string,owner?:number|null){
 const query=new URLSearchParams({view:state==='done'?'completed':state==='blocked'?'blocked':state==='due'?'due':'all',deleted_scope:deletedScope});
 if(source)query.set('source',source);if(['work_pending','in_progress'].includes(state))query.set('state',state);if(owner!==undefined)query.set('owner',owner===null?'unassigned':String(owner));return `/work?${query}`;
}
export function DashboardOperationsReport({refreshKey=0}:{refreshKey?:number}){
 const auth=useAuthState();
 if(!auth.user||!(Object.keys(sourceLabels)as WorkSource[]).some(source=>canReadOperationsSource(auth.permissions,source)))return null;
 return <OperationsReportPanel key={`${auth.user.id}:${auth.permissions.slice().sort().join('|')}`} permissions={auth.permissions} refreshKey={refreshKey}/>;
}
function OperationsReportPanel({permissions,refreshKey}:{permissions:string[];refreshKey:number}){
 const[source,setSource]=useState(''),[deletedScope,setDeletedScope]=useState('active'),[page,setPage]=useState(1),[data,setData]=useState<Report|null>(null),[loading,setLoading]=useState(true),[error,setError]=useState<unknown>(null),[retry,setRetry]=useState(0),generation=useRef(0);
 useEffect(()=>{
  const current=++generation.current;setData(null);setError(null);setLoading(true);
  const query=new URLSearchParams({deleted_scope:deletedScope,assignee_page:String(page)});if(source)query.set('source',source);
  void apiClient.get<Report>(`/song-thanh/operations/report?${query}`).then(value=>{if(current===generation.current)setData(value);}).catch(cause=>{if(current===generation.current)setError(cause);}).finally(()=>{if(current===generation.current)setLoading(false);});return()=>{generation.current++;};
 },[source,deletedScope,page,retry,refreshKey]);
 return <section aria-label="Báo cáo công việc vận hành" className={styles.panel}>
  <header className={styles.header}><div><h2>Tiến độ công việc</h2><p>Trạng thái hiện tại · tất cả ngày tạo · trong phạm vi bạn được xem</p></div><Button type="button" variant="secondary" disabled={loading} onClick={()=>setRetry(value=>value+1)}>Làm mới báo cáo vận hành</Button></header>
  <div className={styles.filterBar}>
   <Field label="Phân hệ báo cáo vận hành"><Select value={source} onChange={event=>{setSource(event.target.value);setPage(1);}}><option value="">Tất cả phân hệ được phép</option>{(Object.keys(sourceLabels)as WorkSource[]).filter(key=>canReadOperationsSource(permissions,key)).map(key=><option key={key} value={key}>{sourceLabels[key]}</option>)}</Select></Field>
   <Field label="Lưu trữ báo cáo vận hành"><Select value={deletedScope} onChange={event=>{setDeletedScope(event.target.value);setPage(1);}}><option value="active">Chưa lưu trữ</option><option value="deleted">Đã lưu trữ</option><option value="all">Cả hai</option></Select></Field>
  </div>
  {loading&&<p role="status" className={styles.empty}>Đang tổng hợp công việc…</p>}{Boolean(error)&&<ErrorMessagePanel error={error} compact revealOnMount={false}/>}
  {data&&<>
   <div className={styles.meta}><span>{number(data.counts.total)} công việc · {source?sourceLabels[source as WorkSource]:'Tất cả phân hệ được phép'}</span><span>Cập nhật {new Date(data.as_of).toLocaleTimeString('vi-VN',{timeZone:'Asia/Ho_Chi_Minh',hour:'2-digit',minute:'2-digit'})}</span></div>
   <div className={styles.metrics} aria-label="Số chính của công việc">{stateColumns.map(([key,label])=><Link key={key} className={styles.metric} data-warning={key==='blocked'&&data.counts.blocked>0||undefined} href={workLink(source as WorkSource||undefined,key,deletedScope)} aria-label={`Mở ${label.toLocaleLowerCase('vi-VN')} trong báo cáo`}><span>{label}</span><strong>{number(data.counts[key])}</strong><small>Xem công việc</small></Link>)}</div>
   <div className={styles.insight}><p><strong>{number(data.counts.total-data.counts.done)}</strong> công việc chưa xong / {number(data.counts.total)} công việc trong phạm vi</p><Link href={workLink(source as WorkSource||undefined,'all',deletedScope)}>Xem toàn bộ công việc →</Link></div>
   <section className={styles.deadline} aria-label="Thời hạn vận hành hiện hành"><div><p><strong>{number(data.counts.overdue)}</strong> quá hạn · <strong>{number(data.counts.due_soon)}</strong> đến hạn trong 24 giờ</p><p className="text-xs text-muted-foreground">{number(data.counts.without_deadline)} việc đang mở chưa có thời hạn. Các số thời hạn nằm trong nhóm công việc ở trên.</p></div><Link href={workLink(source as WorkSource||undefined,'due',deletedScope)}>Mở việc đến hạn và quá hạn →</Link></section>
   <section className={styles.tableSurface} aria-label="Công việc theo phân hệ"><header className={styles.tableHeading}><h3>Việc đang dồn ở đâu?</h3><p>Mỗi công việc chỉ thuộc một trạng thái. Bấm số để mở đúng danh sách.</p></header><div className={styles.tableScroll} tabIndex={0} aria-label="Bảng công việc theo phân hệ"><table className={styles.table}><thead><tr><th>Phân hệ</th><th className={styles.numeric}>Tổng</th>{stateColumns.map(([key,label])=><th key={key} className={styles.numeric}>{label}</th>)}</tr></thead><tbody>{data.by_source.map(row=><tr key={row.source_module}><td><Link href={workLink(row.source_module,'all',deletedScope)}>{sourceLabels[row.source_module]}</Link></td><td className={styles.numeric}>{number(row.total)}</td>{stateColumns.map(([key,label])=><td key={key} className={styles.numeric}><Link aria-label={`Mở ${label.toLocaleLowerCase('vi-VN')} ${sourceLabels[row.source_module]}`} href={workLink(row.source_module,key,deletedScope)}>{number(row[key])}</Link></td>)}</tr>)}</tbody></table></div>{!data.by_source.length&&<p className={styles.empty}>Không có công việc trong phạm vi này.</p>}</section>
   <details className={styles.disclosure}><summary>Phân công liên hệ và báo giá</summary><section aria-label="Phân công liên hệ và báo giá" className={styles.tableSurface}><div className={styles.tableScroll} tabIndex={0} aria-label="Bảng công việc theo người phụ trách"><table className={styles.table}><thead><tr><th>Người phụ trách</th><th>Nguồn</th><th className={styles.numeric}>Chưa xong</th><th className={styles.numeric}>Cần kiểm tra</th><th className={styles.numeric}>Đã xong</th></tr></thead><tbody>{data.by_assignee.map(row=><tr key={`${row.source_module}:${row.assigned_to}`}><td><Link href={workLink(row.source_module,'all',deletedScope,row.assigned_to)}>{row.assignee_name??'Chưa phân công'}</Link></td><td>{sourceLabels[row.source_module]}</td><td className={styles.numeric}>{number(row.total-row.done)}</td><td className={styles.numeric}>{number(row.blocked)}</td><td className={styles.numeric}>{number(row.done)}</td></tr>)}</tbody></table></div>{!data.by_assignee.length&&<p className={styles.empty}>Không có dữ liệu phân công trong phạm vi này.</p>}{data.assignee_pagination.total>20&&<nav aria-label="Trang phân công vận hành" className={styles.pagination}><Button type="button" variant="secondary" disabled={loading||page<=1} onClick={()=>setPage(value=>value-1)}>Phân công trang trước</Button><span>Trang {page}/{Math.max(1,Math.ceil(data.assignee_pagination.total/20))}</span><Button type="button" variant="secondary" disabled={loading||page*20>=data.assignee_pagination.total} onClick={()=>setPage(value=>value+1)}>Phân công trang sau</Button></nav>}</section></details>
   <details className={styles.disclosure}><summary>Cách tính và phạm vi vận hành</summary><div className={styles.definitions}>{Object.values(data.definitions).map(definition=><p key={definition}>{definition}</p>)}</div></details>
  </>}
 </section>;
}

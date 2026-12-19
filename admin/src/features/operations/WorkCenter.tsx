'use client';
import { RefreshCw, Search } from '@/components/icons';
import { CollapsibleSection } from '@/components/ui/CollapsibleSection';
import {CareReport} from '../contact/CareReport';
import {FollowupQueue} from '../contact/FollowupQueue';
import Link from 'next/link';
import {Pagination} from '@/components/data-table/Pagination';
import {useRouter,useSearchParams} from 'next/navigation';
import { useCallback,useEffect,useRef,useState } from 'react';
import { useAuthState } from '@/features/auth/useAuthState';
import { apiClient,ApiClientError } from '@/lib/api-client';
import { formatDate } from '@/lib/formatters';
import { operationsRoot,sourceLabels,workLabels,canReadOperationsSource,type WorkSource } from './operations.types';
import {askNiaForWork,workAction,workHref,workNextStep} from './workGuidance';
import { OperationsRulePanel } from './OperationsRulePanel';
type WorkItem={work_item_id:string;source_module:WorkSource;source_record_id:string;title:string;route:string;source_status:string;work_state:string;blocker_reason:string|null;assignee_name:string|null;created_at:string;version:string|number;is_appointment?:boolean;due_at:string|null;deadline_state:string;sla_name:string|null;allowed_actions:string[]};
type WorkPage={items:WorkItem[];pagination:{page:number;page_size:number;total:number};capabilities:WorkSource[];notice:string|null};
const views=[['mine','Việc của tôi'],['available','Chờ tiếp nhận'],['waiting','Chờ người khác'],['blocked','Cần chú ý'],['due','Trong 24 giờ và quá hạn'],['completed','Đã kết thúc'],['all','Tất cả trong phạm vi']];
export function WorkCenter(){
  const auth=useAuthState();
  return <WorkCenterContent key={auth.user?.id+':'+auth.permissions.join('|')}/>;
}
function WorkCenterContent(){
  const auth=useAuthState(),key=auth.user?.id+':'+auth.permissions.join('|');
  const router=useRouter(),params=useSearchParams(),requested=params.get('view'),initialView=views.some(([value])=>value===requested)?requested!:'mine';
  const requestedSource=params.get('source')??'',requestedState=params.get('state')??'',requestedOwner=params.get('owner')??'',requestedDeleted=params.get('deleted_scope')??'all',requestedQuery=params.get('q')??'';
  const [view,setView]=useState(initialView),[source,setSource]=useState(requestedSource),[query,setQuery]=useState(requestedQuery),[search,setSearch]=useState(requestedQuery),[page,setPage]=useState(1),[state,setState]=useState(requestedState),[owner,setOwner]=useState(requestedOwner),[deletedScope,setDeletedScope]=useState(requestedDeleted);
  useEffect(()=>{setView(initialView);setSource(requestedSource);setState(requestedState);setOwner(requestedOwner);setDeletedScope(requestedDeleted);setPage(1);},[initialView,requestedSource,requestedState,requestedOwner,requestedDeleted]);
  useEffect(()=>{setQuery(requestedQuery);setSearch(requestedQuery);setPage(1);},[requestedQuery]);
  function updateLocation(patch:Record<string,string>){const values={view,source,state,owner,deleted_scope:deletedScope==='all'?'':deletedScope,q:search,...patch},next=new URLSearchParams();for(const[key,value]of Object.entries(values))if(value)next.set(key,value);router.replace(`/work?${next}`,{scroll:false});}
  function selectView(value:string){setView(value);setPage(1);if(value==='completed')setState('');updateLocation({view:value,...(value==='completed'?{state:''}:{})});}
  const [data,setData]=useState<WorkPage>({items:[],pagination:{page:1,page_size:20,total:0},capabilities:[],notice:null}),[error,setError]=useState(''),[loading,setLoading]=useState(true),[busy,setBusy]=useState('');
  const generation=useRef(0);
  const hasCare=auth.permissions.some(code=>['contact.read','quote.read'].includes(code));
  const filtered=!!(source||search||state||owner||deletedScope!=='all');
  const manager=auth.roles.includes('super_admin');
  const reports=hasCare&&(manager||auth.roles.includes('sales_admin'));
  const reviewing=params.get('tab')==='reviews';
  const reportOpen=reports&&params.has('performance');
  const [selectedPeriod, setPeriod] = useState('');
  const period = selectedPeriod || params.get('performance') || 'month';
  const reportHref = '/work?performance=' + encodeURIComponent(period);
  const showCare=hasCare&&params.has('care');
  const load=useCallback(async()=>{
    if(reportOpen||showCare||!auth.hydrated||!auth.user)return;const current=++generation.current;setLoading(true);setError('');
    try{const params=new URLSearchParams({view,page:String(page)});if(source)params.set('source',source);if(search)params.set('q',search);if(state)params.set('state',state);if(owner)params.set('owner',owner);if(deletedScope!=='all')params.set('deleted_scope',deletedScope);const result=await apiClient.get<WorkPage>(`${operationsRoot}/work?${params}`);if(current===generation.current)setData(result);}
    catch(error){if(current===generation.current){setData({items:[],pagination:{page:1,page_size:20,total:0},capabilities:[],notice:null});setError(error instanceof ApiClientError?error.serverMessage:'Chưa tải được công việc. Vui lòng thử lại.');}}
    finally{if(current===generation.current)setLoading(false);}
  },[reportOpen,showCare,auth.hydrated,auth.user,view,source,page,search,state,owner,deletedScope]);
  useEffect(()=>{setData(previous=>({...previous,items:[]}));void load();return()=>{generation.current++;};},[key,load]);
  useEffect(()=>{const refresh=()=>void load();window.addEventListener('focus',refresh);window.addEventListener('operations-inbox-changed',refresh);const timer=setInterval(refresh,60_000);return()=>{clearInterval(timer);window.removeEventListener('focus',refresh);window.removeEventListener('operations-inbox-changed',refresh);};},[load]);
  async function claim(item:WorkItem){setBusy(item.work_item_id);setError('');try{await apiClient.post(`${operationsRoot}/work/${item.source_module}/${item.source_record_id}/claim`,{expected_version:Number(item.version)});await load();window.dispatchEvent(new Event('operations-inbox-refresh'));}catch(error){setError(error instanceof ApiClientError?error.serverMessage:'Chưa nhận được công việc. Hãy nạp lại danh sách.');}finally{setBusy('');}}
  return <section className="mx-auto max-w-7xl space-y-3 sm:space-y-5 sm:px-6 sm:py-5">
    <div className="flex flex-wrap items-center justify-between gap-3"><div><h1 className="text-2xl font-semibold">Công việc</h1></div><Link href="/notifications" className="text-sm text-primary underline">Thông báo</Link></div>
    {hasCare && <nav aria-label="Loại công việc" className="flex flex-wrap items-stretch justify-between gap-1 border-b border-border text-sm font-semibold sm:justify-start sm:gap-5">
      {[
        ['/work','Danh sách công việc','Danh sách'],
        ['/work?care=active','Chăm sóc và hoa hồng','Chăm sóc'],
        ...(reports ? [
          [reportHref,manager?'Báo cáo kinh doanh':'Kết quả của tôi',manager?'Báo cáo':'Kết quả'],
          [reportHref+'&tab=reviews',manager?'Đánh giá nhân viên':'Đánh giá của tôi','Đánh giá']
        ] : [])
      ].map(([href,label,short],i)=>
        <Link key={href} href={href} aria-current={i===(reportOpen?(reviewing?3:2):showCare?1:0)?'page':undefined}
          className="flex min-h-11 items-center border-b-2 border-transparent px-1 text-muted-foreground aria-[current=page]:border-primary aria-[current=page]:text-primary">
          <span className="sm:hidden">{short}</span><span className="hidden sm:inline">{label}</span>
        </Link>)}
    </nav>}
    {reportOpen ? <CareReport key={key + ':' + auth.roles.join() + ':' + params.toString()} initialMonth={params.get('performance')??''}
      reviewMode={reviewing} onMonthChange={setPeriod} initialStaff={manager ? params.get('staff')??'' : ''} /> : showCare ? <FollowupQueue key={key+params.get('care')+params.get('staff')} initialStaff={manager && /^\d{1,9}$/.test(params.get('staff')??'') ? params.get('staff')! : ''} initial={params.get('care')??'active'}/> : <>
    <select aria-label="Góc nhìn công việc" className="min-h-11 w-full rounded-lg border border-border bg-panel px-3 font-medium sm:hidden"
      value={view} onChange={event=>selectView(event.target.value)}>
      {views.map(([value,label])=><option key={value} value={value}>{label}</option>)}
    </select>
    <div role="tablist" aria-label="Góc nhìn công việc" className="hidden flex-wrap gap-x-5 gap-y-1 sm:flex">{views.map(([value,label])=><button key={value} type="button" role="tab" aria-selected={view===value} className={`min-h-11 md:min-h-10 text-sm hover:text-primary ${view===value?'font-semibold text-primary underline underline-offset-8':'text-muted-foreground'}`} onClick={()=>selectView(value)}>{label}</button>)}</div>
    <form role="search" className="flex items-center gap-2" onSubmit={event=>{
      event.preventDefault();
      setSearch(query.trim());
      setPage(1);
      updateLocation({q:query.trim()});
    }}>
      <input value={query} onChange={event=>setQuery(event.target.value)}
        type="search" aria-label="Tìm tên công việc" placeholder="Tìm tên công việc" maxLength={200}
        className="min-h-11 min-w-0 flex-1 rounded-lg border border-border bg-panel px-3 sm:max-w-lg sm:text-sm"/>
      <button type="submit" aria-label="Tìm kiếm" className="inline-flex min-h-11 min-w-11 items-center justify-center gap-2 rounded-lg bg-primary px-3 text-sm text-primary-foreground">
        <Search size={17}/><span className="hidden sm:inline">Tìm kiếm</span>
      </button>
      <button type="button" disabled={loading} onClick={()=>void load()} aria-label="Làm mới"
        className="inline-flex min-h-11 min-w-11 items-center justify-center gap-2 text-sm text-primary">
        <RefreshCw size={17}/><span className="hidden sm:inline">Làm mới</span>
      </button>
    </form>
    <CollapsibleSection compact defaultOpen={Boolean(source||state||owner||deletedScope!=='all')}
      title={source||state||owner||deletedScope!=='all'?'Bộ lọc đang áp dụng':'Bộ lọc công việc'}>
      <div className="flex flex-wrap items-end gap-3">
        <label className="text-sm">Phân hệ
          <select value={source} onChange={event=>{setSource(event.target.value);setPage(1);updateLocation({source:event.target.value});}}
            className="mt-1 block min-h-11 rounded-lg border border-border bg-panel px-3">
            <option value="">Tất cả phân hệ</option>
            {(Object.keys(sourceLabels) as WorkSource[]).filter(module=>canReadOperationsSource(auth.permissions,module))
              .map(module=><option key={module} value={module}>{sourceLabels[module]}</option>)}
          </select>
        </label>
        <label className="text-sm">Tiến độ công việc<select value={state} disabled={view==='completed'} onChange={event=>{setState(event.target.value);setPage(1);updateLocation({state:event.target.value});}} className="mt-1 block min-h-11 rounded-lg border border-border bg-panel px-3"><option value="">Tất cả tiến độ</option><option value="work_pending">Chờ xử lý</option><option value="in_progress">Đang xử lý</option><option value="blocked">Cần kiểm tra</option></select></label><label className="text-sm">Lưu trữ<select value={deletedScope} onChange={event=>{setDeletedScope(event.target.value);setPage(1);updateLocation({deleted_scope:event.target.value==='all'?'':event.target.value});}} className="mt-1 block min-h-11 rounded-lg border border-border bg-panel px-3"><option value="all">Cả hai</option><option value="active">Chưa lưu trữ</option><option value="deleted">Đã lưu trữ</option></select></label>{owner&&<p className="flex min-h-11 items-center gap-2 text-sm">{owner==='unassigned'?'Chưa phân công':data.items[0]?.assignee_name??'Đang lọc theo người phụ trách'}<button type="button" className="min-h-11 px-2 text-primary underline" onClick={()=>{setOwner('');setPage(1);updateLocation({owner:''});}}>Bỏ lọc người phụ trách</button></p>}</div></CollapsibleSection>
    {error?<p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</p>:null}
    {data.notice&&(view==='due'||!data.capabilities.length)?<p className="text-sm text-muted-foreground">{data.notice}</p>:null}
    {loading&&<p role="status" className="text-sm text-muted-foreground">Đang tải công việc…</p>}
    {!!data.items.length&&<section aria-label="Danh sách công việc" className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-panel">{data.items.map(item=><article key={item.work_item_id} className="min-w-0 space-y-2 p-4 sm:px-5"><div className="flex flex-wrap gap-2 text-xs text-muted-foreground"><span>{sourceLabels[item.source_module]}</span><span>·</span><span>{workLabels[item.work_state]??item.source_status}</span><span className="ml-auto">{formatDate(item.created_at)}</span></div><h2 className="break-words font-semibold [overflow-wrap:anywhere]">{item.title}</h2><p className="text-sm">Phụ trách: {item.assignee_name??(item.source_module==='product_revision'?'Người có quyền công bố':item.source_module==='media'?'Người quản lý lượt ảnh':'Chưa có người phụ trách')}</p>{(item.blocker_reason||!['contact','quote'].includes(item.source_module))&&<p className="text-sm text-muted-foreground">{item.blocker_reason||workNextStep(item.source_module)}</p>}{item.due_at&&<p className="text-xs text-muted-foreground">{item.deadline_state==='overdue'?(item.is_appointment?'Trễ hẹn':'Quá hạn'):(item.is_appointment?'Hẹn khách':'Thời hạn')}: {formatDate(item.due_at)}</p>}<div className="flex flex-wrap gap-4"><Link href={workHref(item)} className="inline-flex min-h-11 md:min-h-9 items-center text-sm font-medium text-primary underline">{item.is_appointment && !item.blocker_reason ? 'Mở lịch hẹn' : workAction(item.source_module,item.blocker_reason)}</Link>{auth.permissions.includes('ai.use')&&item.work_state!=='done'&&<button type="button" className="min-h-11 text-sm font-medium text-primary underline" onClick={()=>askNiaForWork(item)}>Nhờ NIA hỗ trợ</button>}{item.allowed_actions.includes('claim')?<button type="button" disabled={!!busy} onClick={()=>void claim(item)} className="min-h-11 md:min-h-9 text-sm font-medium text-primary disabled:opacity-50">{busy===item.work_item_id?'Đang nhận…':'Nhận công việc'}</button>:null}</div></article>)}</section>}
    {!loading&&!error&&!data.items.length&&<div role="status" className="border-y border-border py-7 text-center text-sm">
      <p className="font-medium">{filtered?'Không tìm thấy việc khớp với bộ lọc.':view==='mine'?'Bạn chưa có việc được giao.':view==='available'?'Không có việc chờ tiếp nhận.':view==='completed'?'Chưa có việc đã kết thúc.':'Danh sách này đang trống.'}</p>
      {filtered?<Link href={'/work?view='+view} className="inline-flex items-center min-h-11 font-medium text-primary">Xóa bộ lọc</Link>:view==='mine'&&<button type="button" className="min-h-11 font-medium text-primary" onClick={()=>selectView(manager?'all':'available')}>{manager?'Xem việc của cả nhóm →':'Xem việc chờ tiếp nhận →'}</button>}
    </div>}
    {data.pagination.total>20&&<Pagination page={page} pageSize={20} total={data.pagination.total} onPageChange={setPage} disabled={loading}/>}
    {auth.permissions.includes('operations.manage_rules')?<CollapsibleSection compact className="border-t border-border pt-3" title="Cấu hình thông báo và thời hạn"><OperationsRulePanel/></CollapsibleSection>:null}
    </>}
  </section>;
}

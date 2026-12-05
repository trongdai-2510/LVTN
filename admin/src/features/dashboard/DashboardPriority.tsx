'use client';

import Link from 'next/link';
import {useCallback,useEffect,useRef,useState} from 'react';
import {Button} from '@/components/ui/Button';
import {ErrorMessagePanel} from '@/components/ui/ErrorMessagePanel';
import {useAuthState} from '@/features/auth/useAuthState';
import {operationsRoot,sourceLabels,type WorkSource} from '@/features/operations/operations.types';
import {apiClient} from '@/lib/api-client';
import {formatDate} from '@/lib/formatters';

interface Overview {
  counts:Record<'mine'|'available'|'blocked'|'due'|'open',number>;
  capabilities:WorkSource[];
  as_of:string;
  attention:Array<{source_module:WorkSource;source_record_id:string;title:string;route:string;work_state:string;blocker_reason:string|null;due_at:string|null}>;
}
const metrics=[
  {view:'mine',label:'Việc của tôi',definition:'Việc đang mở thuộc trách nhiệm của bạn theo phân hệ gốc.'},
  {view:'available',label:'Chờ nhận / duyệt',definition:'Hàng chờ chung mà quyền hiện tại cho phép bạn tiếp nhận hoặc duyệt.'},
  {view:'blocked',label:'Cần chú ý',definition:'Việc đang bị chặn, gồm người phụ trách mất quyền, xung đột hoặc lần áp dụng thất bại chưa được xử lý.'},
  {view:'due',label:'Đến hạn trong 24 giờ',definition:'Gồm việc quá hạn và đến hạn trong 24 giờ tới, chỉ theo SLA đang bật, đúng phiên bản nguồn và chưa bị chặn.'}
]as const;
export function DashboardPriority({refreshKey=0}:{refreshKey?:number}){
  const auth=useAuthState();
  if(!auth.hydrated||!auth.user||!['contact.read','quote.read','import.read','product_group.read','page_content.read','project.read','service.read'].some(code=>auth.permissions.includes(code)))return null;
  return <PriorityPanel key={auth.user.id+':'+auth.permissions.slice().sort().join('|')} refreshKey={refreshKey}/>;
}
function PriorityPanel({refreshKey}:{refreshKey:number}){
  const [data,setData]=useState<Overview|null>(null),[error,setError]=useState<unknown>(null),[loading,setLoading]=useState(true),generation=useRef(0);
  const load=useCallback(async()=>{
    const current=++generation.current;setLoading(true);setData(null);setError(null);
    try{const result=await apiClient.get<Overview>(`${operationsRoot}/overview`);if(current===generation.current)setData(result);}
    catch(cause){if(current===generation.current)setError(cause);}
    finally{if(current===generation.current)setLoading(false);}
  },[]);
  useEffect(()=>{void load();return()=>{generation.current++;};},[load,refreshKey]);
  useEffect(()=>{const refresh=()=>void load(),timer=setInterval(refresh,60_000);window.addEventListener('focus',refresh);window.addEventListener('operations-inbox-changed',refresh);return()=>{clearInterval(timer);window.removeEventListener('focus',refresh);window.removeEventListener('operations-inbox-changed',refresh);};},[load]);
  return <section aria-label="Việc cần ưu tiên" aria-busy={loading} className="min-w-0 scroll-mt-24 overflow-hidden rounded-lg border border-border bg-panel">
    <header className="flex flex-wrap items-center justify-between gap-3 px-4 py-4 sm:px-5"><div><h2 className="text-lg font-semibold tracking-tight">Việc cần ưu tiên</h2><p className="mt-1 text-xs leading-5 text-muted-foreground">Hiện tại · theo quyền và trách nhiệm của bạn</p></div><Button type="button" variant="secondary" className="min-h-11" disabled={loading} onClick={()=>void load()}>Làm mới việc ưu tiên</Button></header>
    {loading&&<p role="status" className="px-4 pb-4 text-sm text-muted-foreground sm:px-5">Đang đọc trạng thái công việc…</p>}
    {Boolean(error)&&<div className="px-4 pb-4 sm:px-5"><ErrorMessagePanel error={error} compact revealOnMount={false}/></div>}
    {data&&<>
      <nav aria-label="Góc nhìn công việc từ Dashboard" className="grid grid-cols-2 border-y border-border lg:grid-cols-4">{metrics.map((metric,index)=><Link key={metric.view} href={`/work?view=${metric.view}`} aria-label={`${metric.label}: ${data.counts[metric.view].toLocaleString('vi-VN')}`} title={metric.definition} className={`min-w-0 px-4 py-4 transition-colors hover:bg-muted/40 focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary sm:px-5 ${index%2?'border-l border-border':''} ${index>1?'border-t border-border lg:border-t-0':''} ${index===2?'lg:border-l':''}`}><span className="block text-xs leading-5 text-muted-foreground">{metric.label}</span><strong className={`mt-1 block text-2xl font-semibold tabular-nums ${metric.view==='blocked'&&data.counts.blocked?'text-amber-800':'text-text'}`}>{data.counts[metric.view].toLocaleString('vi-VN')}</strong></Link>)}</nav>
      <div className="px-4 py-4 sm:px-5"><div className="flex flex-wrap items-center justify-between gap-2"><h3 className="text-sm font-semibold">Bản ghi cần chú ý</h3><Link href="/work" className="inline-flex min-h-11 items-center text-sm font-medium text-primary underline underline-offset-4">Mở Công việc</Link></div>
        <ul className="divide-y divide-border">{data.attention.map(item=><li key={item.source_module+item.source_record_id} className="grid min-w-0 gap-2 py-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-start"><div className="min-w-0"><p className="mb-1 text-xs text-muted-foreground">{sourceLabels[item.source_module]}</p><Link href={item.route} className="font-medium leading-6 text-primary underline underline-offset-4 [overflow-wrap:anywhere]">{item.title}</Link><p className={`mt-1 text-xs leading-5 ${item.blocker_reason?'text-amber-800':'text-muted-foreground'}`}>{item.blocker_reason??'Có thời hạn theo SLA đang bật. Mở bản ghi để tiếp tục xử lý.'}</p></div>{item.due_at&&<p className="text-xs leading-5 text-muted-foreground">{item.due_at<data.as_of?'Quá hạn':'Thời hạn'}<time dateTime={item.due_at} className="block">{formatDate(item.due_at)}</time></p>}</li>)}</ul>
        {!data.attention.length&&<p className="py-3 text-sm leading-6 text-muted-foreground">{data.capabilities.length?'Không có việc bị chặn hoặc đến hạn trong 24 giờ trong phạm vi hiện tại.':'Bạn chưa có quyền nguồn phù hợp.'}</p>}
        <details className="mt-2 text-xs leading-5 text-muted-foreground"><summary className="min-h-11 cursor-pointer py-2 font-medium">Cách tính số việc</summary><div className="space-y-2 pb-2">{metrics.map(metric=><p key={metric.view}><strong>{metric.label}:</strong> {metric.definition}</p>)}<p>Một việc có thể xuất hiện ở nhiều góc nhìn; không cộng các số này thành tổng. Không tự đặt thời hạn khi thiếu SLA hoặc mốc dữ liệu. Đọc thông báo không hoàn tất công việc.</p></div></details>
      </div>
    </>}
  </section>;
}

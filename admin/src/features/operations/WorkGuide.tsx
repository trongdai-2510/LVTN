'use client';
import { CollapsibleSection } from '@/components/ui/CollapsibleSection';
import Link from 'next/link';
import {useCallback,useEffect,useRef,useState} from 'react';
import {useSearchParams} from 'next/navigation';
import {useAuthState} from '@/features/auth/useAuthState';
import {apiClient} from '@/lib/api-client';
import {askNiaForWork} from './workGuidance';
import {operationsRoot,sourceLabels,type WorkSource} from './operations.types';

type Guide={source_module:WorkSource;source_record_id:string;title:string;route:string;work_state:string;blocker_reason:string|null;steps:string[];completion:string;done:boolean;progress:{total_files:number;processed_files:number;skipped_files:number}|null};
export function WorkGuide(){
  const params=useSearchParams(),auth=useAuthState(),source=params.get('work_source')??'',id=params.get('work_id')??'';
  const valid=Object.hasOwn(sourceLabels,source)&&/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id);
  const identity=`${source}:${id}:${auth.user?.id}:${auth.permissions.slice().sort().join(',')}`;
  const[data,setData]=useState<{identity:string;guide:Guide}|null>(null),[error,setError]=useState(''),[loading,setLoading]=useState(false),generation=useRef(0);
  const load=useCallback(async()=>{const current=++generation.current;if(!valid||!auth.hydrated)return;setLoading(true);setError('');
    try{const guide=await apiClient.get<Guide>(`${operationsRoot}/work/${source}/${id}/guide`);if(current===generation.current)setData({identity,guide});}
    catch{if(current===generation.current){setData(null);setError('Chưa đọc được hướng dẫn của việc này. Hãy tải lại hoặc mở danh sách Công việc.');}}
    finally{if(current===generation.current)setLoading(false);}
  },[valid,auth.hydrated,source,id,identity]);
  useEffect(()=>{setData(null);void load();const refresh=()=>void load();window.addEventListener('focus',refresh);window.addEventListener('operations-inbox-changed',refresh);const timer=setInterval(refresh,15000);return()=>{generation.current++;clearInterval(timer);window.removeEventListener('focus',refresh);window.removeEventListener('operations-inbox-changed',refresh);};},[load]);
  if(!valid)return null;
  const guide=data?.identity===identity?data.guide:null;
  const actions = guide && (<div className="mt-2 flex flex-wrap gap-3">{source==='product_revision'&&!guide.done&&<a href={`#revision-${id}`} className="inline-flex min-h-11 items-center text-sm font-medium text-primary underline">Xem thay đổi cần xử lý</a>}{auth.permissions.includes('ai.use')&&!guide.done&&<button type="button" className="min-h-11 px-2 text-sm text-primary underline" onClick={()=>askNiaForWork(guide)}>Nhờ NIA xử lý việc này</button>}<button type="button" disabled={loading} className="min-h-11 px-2 text-sm text-muted-foreground underline" onClick={()=>void load()}>Kiểm tra lại tiến độ</button></div>);
  if (guide && !error && (source === 'contact' || source === 'quote')) {
    return (
      <section aria-label="Hướng dẫn xử lý công việc" className="mb-3 flex flex-wrap items-start gap-x-5 text-sm">
        <Link href="/work?view=mine" className="inline-flex min-h-11 items-center font-medium text-primary hover:underline">← Công việc</Link>
        {guide.done ? <span className="py-3 text-emerald-800">Đã xử lý</span> : (
          <CollapsibleSection compact className="w-full sm:w-auto sm:min-w-56" title="Hướng dẫn xử lý">
            <ol className="list-decimal space-y-1 pl-5">{guide.steps.map((step,index)=><li key={index}>{step}</li>)}</ol>
            <p className="mt-2">{guide.completion}</p>
            {actions}
          </CollapsibleSection>
        )}
        {!guide.done && guide.blocker_reason && <p className="w-full text-amber-900">{guide.blocker_reason}</p>}
      </section>
    );
  }
  return <section aria-label="Hướng dẫn xử lý công việc" aria-busy={loading} className="mb-5 rounded-lg border border-border bg-panel p-4">
    <div className="flex flex-wrap items-center justify-between gap-3"><div className="min-w-0"><h2 className="break-words text-sm font-semibold">{guide?.done?'Đã xử lý':source==='product_revision'?'Thay đổi cần quyết định':guide?.title??'Công việc đang mở'}</h2></div><Link href="/dashboard" className="text-sm text-primary underline">Về Tổng quan</Link></div>
    {error?<p role="alert" className="mt-3 text-sm">{error} <Link href="/work" className="underline">Mở Công việc</Link></p>:!guide?<p role="status" className="mt-3 text-sm">Đang đọc trạng thái và bước cần làm…</p>:<>
      {!guide.done&&source==='product_revision'?<p className="mt-2 text-sm">Xem thay đổi bên dưới, rồi chọn áp dụng hoặc giữ nội dung hiện tại để kết thúc việc này.</p>:guide.blocker_reason&&!guide.done&&<p className="mt-3 text-sm"><strong>Đang vướng:</strong> {guide.blocker_reason}</p>}
      {guide.progress&&<p className="mt-2 text-sm">Đã xử lý {guide.progress.processed_files+guide.progress.skipped_files}/{guide.progress.total_files} tệp.</p>}
      {!guide.done&&source!=='product_revision'&&<details className="mt-2 text-sm"><summary className="min-h-11 cursor-pointer py-3">Xem cách xử lý và điều kiện hoàn tất</summary><ol className="list-decimal space-y-2 pl-5 leading-6">{guide.steps.map((step,index)=><li key={index}>{step}</li>)}</ol><p className="mt-3 leading-6">{guide.completion}</p></details>}
      {actions}
    </>}
  </section>;
}

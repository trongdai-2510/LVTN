'use client';
import Link from 'next/link';
import { useCallback,useEffect,useRef,useState } from 'react';
import { BellRing, RefreshCw } from '@/components/icons';
import { apiClient,ApiClientError } from '@/lib/api-client';
import { useAuthState } from '@/features/auth/useAuthState';
import { authStore } from '@/features/auth/auth.store';
import { ReviewNotices } from '@/features/operations/ReviewNotices';
import { NotificationCard } from '@/features/operations/NotificationCard';
import { operationsRoot,type InboxPage } from '@/features/operations/operations.types';

export function AdminNotifications({hydrated,permissions}:{hydrated:boolean;permissions:string[]}){
  const auth=useAuthState();
  return <NotificationsContent key={auth.user?.id+':'+permissions.join('|')} hydrated={hydrated} permissions={permissions}/>;
}
function NotificationsContent({hydrated,permissions}:{hydrated:boolean;permissions:string[]}){
  const auth=useAuthState(),[open,setOpen]=useState(false),[data,setData]=useState<InboxPage>({items:[],unread_count:0,next_cursor:null});
  const [loading,setLoading]=useState(true),[busy,setBusy]=useState(false),[error,setError]=useState('');
  const root=useRef<HTMLDivElement>(null),button=useRef<HTMLButtonElement>(null),generation=useRef(0),inFlight=useRef(false);
  const [unread,setUnread]=useState(false);
  const lastReviews = useRef<string | undefined>(undefined);
  const key=auth.user?.id+':'+permissions.join('|');
  const load=useCallback(async()=>{
    if(!hydrated||!auth.user||inFlight.current)return;
    const current=generation.current;inFlight.current=true;setLoading(true);
    try{const next=await apiClient.get<InboxPage>(`${operationsRoot}/notifications${unread?"?state=unread":""}`);if(current===generation.current){
      setData(next);setError('');
      const stamp = JSON.stringify(next.pending_reviews ?? []);
      if (lastReviews.current !== undefined && lastReviews.current !== stamp) {
        window.dispatchEvent(new Event('care-reviews-changed'));
      }
      lastReviews.current = stamp;
    }}
    catch(error){if(current===generation.current){setData({items:[],unread_count:0,next_cursor:null});setError(error instanceof ApiClientError?error.serverMessage:'Không thể tải thông báo. Hãy thử lại.');}}
    finally{if(current===generation.current){inFlight.current=false;setLoading(false);}}
  },[hydrated,auth.user,unread]);
  useEffect(()=>{
    generation.current++;inFlight.current=false;setData(prev=>({...prev,items:[]}));void load();
    return()=>{generation.current++;inFlight.current=false;};
  },[key,load]);
  useEffect(()=>{
    if(!hydrated||!auth.user)return;
    let closed=false,abort:AbortController|undefined,reconnect:ReturnType<typeof setTimeout>|undefined;
    const start=async()=>{
      if(closed)return;abort=new AbortController();
      try{
        const token=authStore.getAccessToken();if(!token)return;
        const base=process.env.NEXT_PUBLIC_API_BASE_URL?.replace(/\/$/,'')||'http://localhost:4000';
        const response=await fetch(`${base}${operationsRoot}/stream`,{headers:{Authorization:`Bearer ${token}`,Accept:'text/event-stream'},signal:abort.signal});
        if(!response.ok||!response.body)throw new Error('STREAM_UNAVAILABLE');
        const reader=response.body.getReader(),decoder=new TextDecoder();let buffer='';
        try{
          while(!closed){const chunk=await reader.read();if(chunk.done)break;buffer+=decoder.decode(chunk.value,{stream:true}).replace(/\r\n/g,'\n');let boundary;
            while((boundary=buffer.indexOf('\n\n'))>=0){const block=buffer.slice(0,boundary);buffer=buffer.slice(boundary+2);if(block.includes('event: inbox')){void load();window.dispatchEvent(new Event('operations-inbox-changed'));}}
            if(buffer.length>65536)throw new Error('STREAM_FORMAT_INVALID');
          }
        }finally{await reader.cancel().catch(()=>{});}
      }catch{/* Polling and focus fetch remain available while SSE reconnects. */}
      if(!closed){void load();reconnect=setTimeout(()=>void start(),5000);}
    };
    void start();const poll=setInterval(()=>void load(),60_000),refresh=()=>void load();
    window.addEventListener('focus',refresh);window.addEventListener('operations-inbox-refresh',refresh);
    return()=>{closed=true;abort?.abort();clearTimeout(reconnect);clearInterval(poll);window.removeEventListener('focus',refresh);window.removeEventListener('operations-inbox-refresh',refresh);};
  },[key,auth.accessToken,hydrated,load]);
  useEffect(()=>{
    if(!open)return;
    const outside=(event:PointerEvent)=>{if(!root.current?.contains(event.target as Node))setOpen(false);};
    const escape=(event:KeyboardEvent)=>{if(event.key==='Escape'){setOpen(false);button.current?.focus();}};
    document.addEventListener('pointerdown',outside);document.addEventListener('keydown',escape);
    return()=>{document.removeEventListener('pointerdown',outside);document.removeEventListener('keydown',escape);};
  },[open]);
  async function change(id:string,body:{read?:boolean;archived?:boolean}){
    setBusy(true);setError('');try{await apiClient.put(`${operationsRoot}/notifications/${id}`,body);await load();window.dispatchEvent(new Event('operations-inbox-changed'));}catch(error){setError(error instanceof ApiClientError?error.serverMessage:'Chưa thể cập nhật. Hãy thử lại.');}finally{setBusy(false);}
  }
  if(!hydrated||!auth.user)return null;
  return <div className="relative" ref={root}>
    <button type="button" ref={button} className={`relative flex h-11 w-11 items-center justify-center rounded-xl border border-border focus-visible:outline-2 focus-visible:outline-primary ${open?'bg-primary text-white':'bg-primary/5 text-primary hover:bg-primary/10'}`} aria-label={data.unread_count?`${data.unread_count} thông báo chưa đọc`:'Thông báo'} aria-expanded={open} aria-controls={open?'admin-notifications-panel':undefined} onClick={()=>{setOpen(value=>!value);void load();}}>
      <BellRing className="h-5 w-5"/>{data.unread_count?<span className="absolute right-0 top-0 rounded-full border-2 border-panel bg-primary px-1 text-[10px] font-bold text-white">{data.unread_count>99?'99+':data.unread_count}</span>:null}
    </button>
    {open?<section id="admin-notifications-panel" aria-label="Thông báo" className="fixed right-3 top-[calc(var(--topbar-height)+4px)] z-50 w-[min(420px,calc(100vw-24px))] lg:absolute lg:right-0 lg:top-[calc(100%+10px)] overflow-hidden rounded-xl border border-border bg-panel shadow-xl">
      <div className="flex items-center justify-between gap-3 border-b border-border px-4 py-3"><h2 className="font-semibold">Thông báo</h2><div className="flex items-center gap-1">
        <button type="button" aria-pressed={unread} className="min-h-10 rounded-lg px-2.5 text-xs font-semibold text-primary hover:bg-blue-50 aria-pressed:bg-blue-100" onClick={()=>setUnread(v=>!v)}>Chưa đọc ({data.unread_count})</button>
        <button type="button" aria-label="Làm mới thông báo" title="Làm mới" className="grid size-10 place-items-center rounded-lg text-primary hover:bg-blue-50" disabled={loading} onClick={()=>void load()}><RefreshCw size={16}/></button></div></div>
      {error?<div role="alert" className="mx-3 my-3 rounded-xl bg-rose-50 px-4 py-3 text-sm text-rose-900">{error} <button type="button" onClick={()=>void load()} className="underline">Thử lại</button></div>:null}
      <div className="max-h-[min(490px,calc(100dvh-244px))] overscroll-contain divide-y divide-border overflow-y-auto"><ReviewNotices items={data.pending_reviews} onOpen={()=>setOpen(false)}/>{data.items.slice(0,6).map(item=><NotificationCard key={item.id} item={item} busy={busy} onChange={(id,body)=>void change(id,body)} onOpen={()=>setOpen(false)}/>)}{!error&&!data.items.length&&!data.pending_reviews?.length?<p className="p-6 text-center text-sm text-muted-foreground">{loading?'Đang tải thông báo…':unread?'Bạn đã đọc hết thông báo.':'Bạn chưa có thông báo mới.'}</p>:null}</div>
      <div className="flex justify-between gap-3 border-t border-border px-4 py-3 text-sm font-medium text-primary"><Link href="/notifications" onClick={()=>setOpen(false)}>Xem tất cả thông báo</Link><Link href="/work?view=mine" onClick={()=>setOpen(false)}>Việc của tôi</Link></div>
    </section>:null}
  </div>;
}

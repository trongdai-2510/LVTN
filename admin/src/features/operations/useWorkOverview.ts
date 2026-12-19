'use client';
import {useCallback,useEffect,useRef,useState} from 'react';
import {useAuthState} from '@/features/auth/useAuthState';
import {apiClient} from '@/lib/api-client';
import {operationsRoot,type WorkSource} from './operations.types';

export interface WorkAttention {owned?:boolean;available?:boolean;source_module:WorkSource;source_record_id:string;title:string;route:string;work_state:string;blocker_reason:string|null;is_appointment?:boolean;urgent?:boolean;due_at:string|null}
export interface WorkOverview {counts:Record<'mine'|'available'|'blocked'|'due'|'open',number>;capabilities:WorkSource[];as_of:string;attention:WorkAttention[]}

export function useWorkOverview(refreshKey=0){
  const auth=useAuthState();
  const allowed=auth.hydrated&&Boolean(auth.user)&&['contact.read','quote.read','import.read','product_group.read','page_content.read','project.read','service.read'].some(code=>auth.permissions.includes(code));
  const identity=`${auth.user?.id}:${auth.roles.slice().sort().join('|')}:${auth.permissions.slice().sort().join('|')}`;
  const [snapshot,setSnapshot]=useState<{identity:string;data:WorkOverview}|null>(null);
  const [error,setError]=useState<unknown>(null),[loading,setLoading]=useState(false),generation=useRef(0);
  const reload=useCallback(async()=>{
    const current=++generation.current;
    if(!allowed){setSnapshot(null);setError(null);setLoading(false);return;}
    setLoading(true);setError(null);
    try{const data=await apiClient.get<WorkOverview>(`${operationsRoot}/overview`);if(current===generation.current)setSnapshot({identity,data});}
    catch(cause){if(current===generation.current){setSnapshot(null);setError(cause);}}
    finally{if(current===generation.current)setLoading(false);}
  },[allowed,identity]);
  useEffect(()=>{void reload();return()=>{generation.current++;};},[reload,refreshKey]);
  useEffect(()=>{
    if(!allowed)return;
    const refresh=()=>void reload(),timer=setInterval(refresh,60_000);
    window.addEventListener('focus',refresh);window.addEventListener('operations-inbox-changed',refresh);
    return()=>{clearInterval(timer);window.removeEventListener('focus',refresh);window.removeEventListener('operations-inbox-changed',refresh);};
  },[allowed,reload]);
  return{data:snapshot?.identity===identity&&allowed?snapshot.data:null,error,loading,reload,allowed};
}

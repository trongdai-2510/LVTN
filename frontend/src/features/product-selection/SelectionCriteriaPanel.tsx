'use client';
import {useEffect,useRef,useState,type ReactNode} from 'react';
import {useComparison} from '@/features/product-comparison/ComparisonProvider';

/** Keep one set of controlled inputs. On small screens, completed searches
 * move those inputs into a native modal sheet with browser focus/ESC support. */
export function SelectionCriteriaPanel({children,completed,closeVersion}:{children:ReactNode;completed:boolean;closeVersion:number}){
  const [mobile,setMobile]=useState(false),[hasCompared,setHasCompared]=useState(false),[open,setOpen]=useState(false),dialog=useRef<HTMLDialogElement>(null),trigger=useRef<HTMLButtonElement>(null),{setToolPanelOpen}=useComparison();
  useEffect(()=>{const media=matchMedia('(max-width: 1023px)'),sync=()=>{setMobile(media.matches);if(!media.matches)setOpen(false);};sync();media.addEventListener('change',sync);return()=>media.removeEventListener('change',sync);},[]);
  useEffect(()=>{if(completed)setHasCompared(true);},[completed]);
  useEffect(()=>{setOpen(false);},[closeVersion]);
  useEffect(()=>{if(!mobile||!open)return;const panel=dialog.current;if(!panel)return;const overflow=document.body.style.overflow;document.body.style.overflow='hidden';setToolPanelOpen(true);panel.showModal();return()=>{panel.close();document.body.style.overflow=overflow;setToolPanelOpen(false);requestAnimationFrame(()=>trigger.current?.focus({preventScroll:true}));};},[mobile,open,setToolPanelOpen]);
  const content=<div className="min-w-0 space-y-4 rounded-xl border border-borderSoft bg-white p-4 sm:p-5">{children}</div>;
  if(!mobile||!hasCompared)return content;
  return <div className="min-w-0"><button ref={trigger} type="button" className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-lg border border-primary bg-white px-4 text-sm font-semibold text-primaryStrong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary" onClick={()=>setOpen(true)}>Chỉnh nhu cầu</button><dialog ref={dialog} aria-label="Chỉnh nhu cầu lựa chọn" onCancel={event=>{event.preventDefault();setOpen(false);}} className="fixed inset-x-0 bottom-0 top-auto m-0 max-h-[92dvh] w-full max-w-none overflow-y-auto overscroll-contain rounded-t-2xl border-0 bg-white p-0 text-secondary backdrop:bg-secondary/45"><div className="sticky top-0 z-10 flex items-center justify-between gap-3 border-b border-borderSoft bg-white px-4 py-2"><h2 className="font-semibold">Chỉnh nhu cầu</h2><button type="button" aria-label="Đóng chỉnh nhu cầu" className="min-h-11 min-w-11 rounded-lg text-xl focus-visible:outline-2 focus-visible:outline-primary" onClick={()=>setOpen(false)}>×</button></div>{open?content:null}</dialog></div>;
}

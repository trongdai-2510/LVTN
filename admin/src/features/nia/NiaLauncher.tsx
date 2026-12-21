'use client';

import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { usePathname } from 'next/navigation';
import { NIA_OPEN_PAGE } from './niaPresentation';
import dynamic from 'next/dynamic';
import { AssistantMascot } from '@/features/mediaAssistant/AssistantMascot';
import { MEDIA_BATCH_SELECTED_EVENT, MEDIA_BATCH_SELECTION_KEY } from '@/features/mediaAssistant/mediaAssistantTypes';
import styles from './nia.module.css';
import type {NiaContext,NiaWorkContext,NiaWorkRequest} from './nia.types';
const Workspace = dynamic(() => import('./NiaWorkspace').then((module) => module.NiaWorkspace), { loading: () => <p className={styles.panelLoading} role="status">Đang mở NIA…</p> });

export function NiaLauncher({ permissions }: { permissions: string[] }) {
  const [open, setOpen] = useState(false);
  const [opened, setOpened] = useState(false);
  const [greet, setGreet] = useState(false);
  const [mediaBatchId, setMediaBatchId] = useState('');
  const [workRequest,setWorkRequest]=useState<NiaWorkRequest>();
  const [workContext,setWorkContext]=useState<NiaContext>();
  const [work,setWork]=useState<NiaWorkContext>();
  const trigger = useRef<HTMLButtonElement>(null);
  const opener=useRef<HTMLElement|null>(null);
  const panel = useRef<HTMLDivElement>(null);
  const pathname = usePathname();
  useEffect(() => {
    setWorkContext(undefined);setWork(undefined);
    setWorkRequest(undefined);
    const mediaPage = pathname.endsWith('/media');
    if (mediaPage) setMediaBatchId(new URLSearchParams(window.location.search).get('batch_id') || sessionStorage.getItem(MEDIA_BATCH_SELECTION_KEY) || '');
    else setMediaBatchId('');
    const select = (event: Event) => { if (mediaPage) {setWorkContext(undefined);setWork(undefined);setWorkRequest(undefined);setMediaBatchId((event as CustomEvent<string>).detail || '');} };
    const show = (event: Event) => { opener.current=document.activeElement instanceof HTMLElement?document.activeElement:null; if (mediaPage && (event as CustomEvent<string>).detail) setMediaBatchId((event as CustomEvent<string>).detail); setOpened(true); setOpen(true); };
    const helpWork=(event:Event)=>{opener.current=document.activeElement instanceof HTMLElement?document.activeElement:null;const request=(event as CustomEvent).detail;setWorkContext(request.context);setWork(request.work);setWorkRequest(request);setOpened(true);setOpen(true);};
    window.addEventListener('nia-work-request',helpWork);
    window.addEventListener('song-thanh-media-assistant-open', show);
    window.addEventListener(MEDIA_BATCH_SELECTED_EVENT, select);
    return () => { window.removeEventListener('nia-work-request',helpWork);window.removeEventListener('song-thanh-media-assistant-open', show); window.removeEventListener(MEDIA_BATCH_SELECTED_EVENT, select); };
  }, [pathname]);
  useEffect(() => { if (open && !panel.current?.contains(document.activeElement)) panel.current?.focus(); }, [open]);
  useEffect(() => {
    if (!open) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape' && !event.defaultPrevented) {
        setOpen(false);
        restoreFocus();
      }
    }
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener(NIA_OPEN_PAGE, close);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener(NIA_OPEN_PAGE, close);
    };
  }, [open]);
  if (!permissions.includes('ai.use') || pathname.endsWith('/nia')) return null;
  const match = pathname.match(/\/(product-groups|product-variants|quotes|contacts|customers|import|files|page-contents)\/([0-9a-f-]{36})(?:\/|$)/i);
  const mapping: Record<string, string> = { 'product-groups': 'product', 'product-variants': 'variant', quotes: 'quote', contacts: 'contact', customers: 'customer', import: 'import', files: 'file', 'page-contents': 'content' };
  function restoreFocus(){(opener.current?.isConnected?opener.current:trigger.current)?.focus();}
  function close() { setOpen(false); restoreFocus(); }
  return <>
    <button ref={trigger} data-nia-launcher type="button" tabIndex={open?-1:0} className={styles.launcher} aria-label="Mở NIA" aria-expanded={open} aria-controls={opened ? 'nia-quick-panel' : undefined} onPointerEnter={() => setGreet(true)} onPointerLeave={() => setGreet(false)} onFocus={() => setGreet(true)} onBlur={() => setGreet(false)} onClick={() => { opener.current=trigger.current;setOpened(true); setOpen((value) => !value); }}>
      <AssistantMascot state={greet ? 'happy' : 'idle'} size={80} paused={open} />
      <span className={styles.launcherLabel}>NIA</span>
    </button>
    {opened && createPortal(<div id="nia-quick-panel" hidden={!open} ref={panel} tabIndex={-1} role="dialog" aria-label="NIA hỗ trợ nhanh" className={styles.panel}>
      <Workspace key={pathname.endsWith('/media') ? `${pathname}:${mediaBatchId}` : pathname} compact visible={open} onClose={close} request={workRequest} work={work} onRequestHandled={()=>setWorkRequest(undefined)} context={workContext??(match ? { resource: mapping[match[1]], id: match[2] } : mediaBatchId ? { resource: 'media', id: mediaBatchId } : pathname.endsWith('/work')?{resource:'operations'}:pathname.endsWith('/dashboard')?{resource:'dashboard'}:{})} />
    </div>, document.body)}
  </>;
}

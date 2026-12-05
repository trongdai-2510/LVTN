'use client';

import { useEffect, useRef, useState } from 'react';
import { usePathname } from 'next/navigation';
import dynamic from 'next/dynamic';
import styles from './nia.module.css';
const Workspace = dynamic(() => import('./NiaWorkspace').then((module) => module.NiaWorkspace), { loading: () => <p role="status">Đang mở NIA…</p> });

export function NiaLauncher({ permissions }: { permissions: string[] }) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const pathname = usePathname();
  useEffect(() => {
    const show = () => setOpen(true);
    window.addEventListener('song-thanh-media-assistant-open', show);
    return () => window.removeEventListener('song-thanh-media-assistant-open', show);
  }, []);
  useEffect(() => { if (open) panel.current?.focus(); }, [open]);
  if (!permissions.includes('ai.use') || pathname.endsWith('/nia')) return null;
  const match = pathname.match(/\/(product-groups|product-variants|quotes|contacts|customers|import|files|page-contents)\/([0-9a-f-]{36})(?:\/|$)/i);
  const mapping: Record<string, string> = { 'product-groups': 'product', 'product-variants': 'variant', quotes: 'quote', contacts: 'contact', customers: 'customer', import: 'import', files: 'file', 'page-contents': 'content' };
  function close() { setOpen(false); trigger.current?.focus(); }
  return <>
    <button ref={trigger} type="button" className={styles.launcher} aria-label="Mở NIA" aria-expanded={open} aria-controls="nia-quick-panel" onClick={() => setOpen((value) => !value)}>NIA</button>
    {open && <div id="nia-quick-panel" ref={panel} tabIndex={-1} role="dialog" aria-label="NIA hỗ trợ nhanh" className={styles.panel} onKeyDown={(event) => { if (event.key === 'Escape') close(); }}>
      <div className={styles.panelHeader}><span>Hỗ trợ theo ngữ cảnh</span><button type="button" onClick={close} aria-label="Đóng NIA">×</button></div>
      <Workspace compact context={match ? { resource: mapping[match[1]], id: match[2] } : {}} />
    </div>}
  </>;
}

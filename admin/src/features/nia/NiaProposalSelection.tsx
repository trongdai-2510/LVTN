'use client';
import { useState } from 'react';
import { apiClient } from '@/lib/api-client';
import type { NiaProposal } from './nia.types';
import styles from './nia.module.css';
export function NiaProposalSelection({proposals,busy,perform,refresh,onNotice}:{proposals:NiaProposal[];busy:boolean;perform:(fn:()=>Promise<void>)=>Promise<boolean>;refresh:()=>Promise<void>;onNotice:(message:string)=>void}) {
  const [selected,setSelected]=useState<string[]>([]);
  const [results,setResults]=useState<Record<string,string>>({});
  const pending=proposals.filter(p=>p.status==='pending');
  if (pending.length<2 && !Object.keys(results).length) return null;
  return <section className={styles.proposal} aria-label="Chọn thay đổi cần áp dụng"><h2>Những thay đổi đang chờ</h2>
    <p>Chọn từng mục sau khi xem trước/sau bên dưới. Mục không được chọn sẽ giữ nguyên.</p>
    {pending.map((p,index)=><label className={styles.checkboxLabel} key={p.id}><input type="checkbox" checked={selected.includes(p.id)} disabled={busy} onChange={event=>setSelected(ids=>event.target.checked?[...ids,p.id]:ids.filter(id=>id!==p.id))}/>{p.preview.model_code || `Mục ${index+1}`} · {p.preview.field}{results[p.id]&&<span role="status">{results[p.id]}</span>}</label>)}
    <button type="button" className={styles.primary} disabled={busy||!pending.some(p=>selected.includes(p.id))} onClick={()=>void perform(async()=>{
      let done=0,failed=0;
      for(const p of pending.filter(p=>selected.includes(p.id))) {
        try {await apiClient.post(`/song-thanh/nia/actions/${p.id}/confirm`);done++;setResults(current=>({...current,[p.id]:'Đã lưu qua quy trình nghiệp vụ'}));}
        catch {failed++;setResults(current=>({...current,[p.id]:'Chưa lưu; cần kiểm tra lại nguồn, quyền hoặc thời hạn'}));}
      }
      await refresh();setSelected([]);onNotice(`Đã lưu ${done} mục${failed?`; ${failed} mục cần kiểm tra lại`:''}.`);
    })}>Xác nhận các mục đã chọn</button>
  </section>;
}

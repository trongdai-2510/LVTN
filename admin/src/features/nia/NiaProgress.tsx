'use client';
import { useState } from 'react';
import { apiClient } from '@/lib/api-client';
import type { NiaWorkflow } from './nia.types';
import styles from './nia.module.css';
export function NiaProgress({flow,conversationId,busy,perform,refresh,onNotice}:{flow:NiaWorkflow;conversationId:string;busy:boolean;perform:(action:()=>Promise<void>)=>Promise<boolean>;refresh:()=>Promise<void>;onNotice:(text:string)=>void}) {
  const [saving,setSaving] = useState(false), [title,setTitle] = useState(''), [body,setBody] = useState('');
  const labels:Record<string,string> = {running:'Đang thực hiện',paused:'Đã tạm dừng',partial:'Hoàn tất một phần',awaiting_confirmation:'Chờ bạn xác nhận',completed:'Đã hoàn tất',failed:'Chưa hoàn tất',cancelled:'Đã hủy'};
  return <div className={styles.taskProgress}>
    {(flow.plan || flow.resumable || ['running','awaiting_confirmation'].includes(flow.status)) && <>
      <p className={styles.meta} role="status">{labels[flow.status] ?? flow.status}</p>
      {flow.plan && <details open><summary>Kế hoạch công việc · {flow.plan.steps.filter(step=>step.status==='completed').length}/{flow.plan.steps.length} bước</summary>
        <p>{flow.plan.objective}</p><ol>{flow.plan.steps.map(step=><li key={step.id} data-state={step.status}><span>{step.title}</span><small>{step.status==='completed'?'Đã kiểm tra':step.status==='blocked'?'Cần bổ sung':'Chờ thực hiện'}</small></li>)}</ol>
        {flow.plan.hypotheses.length>0 && <details><summary>Những điểm cần xác minh</summary><ul>{flow.plan.hypotheses.map((item,index)=><li key={index}><span>{item.question}</span><small>{item.status==='supported'?'Có nguồn hỗ trợ':item.status==='rejected'?'Nguồn không hỗ trợ':'Chưa đủ bằng chứng'}</small></li>)}</ul></details>}
      </details>}
      {flow.status==='awaiting_confirmation'&&<p className={styles.meta}>Các thay đổi đang chờ bạn xác nhận; chưa được áp dụng.</p>}
      {flow.status==='running'&&!busy&&<button type="button" onClick={()=>void perform(async()=>{await apiClient.post(`/song-thanh/nia/conversations/${conversationId}/pause`);await refresh();onNotice('Đã tạm dừng; tiến độ được giữ lại.');})}>Tạm dừng công việc</button>}
      {flow.resumable && <button type="button" disabled={busy} onClick={()=>void perform(async()=>{await apiClient.post(`/song-thanh/nia/workflows/${flow.id}/resume`);await refresh();onNotice('Đã tiếp tục từ kết quả được lưu.');})}>Tiếp tục công việc</button>}
    </>}
    {flow.usage && <p className={styles.meta}>{(flow.usage.input_tokens+flow.usage.output_tokens).toLocaleString('vi-VN')} token đã ghi nhận</p>}
    {!!flow.unknown_reserved_tokens && <p className={styles.meta}>{flow.unknown_reserved_tokens.toLocaleString('vi-VN')} token đang được dự trữ cho lượt chưa có usage xác nhận.</p>}
    {flow.result && !flow.needs_refresh && <button type="button" disabled={busy} onClick={()=>{setSaving(!saving);setBody(flow.result?.answer.slice(0,2000)??'');}}>Lưu ghi nhớ riêng</button>}
    {saving && <form className={styles.taskForm} onSubmit={event=>{event.preventDefault();void perform(async()=>{await apiClient.post('/song-thanh/nia/memories',{workflow_id:flow.id,title,body,days:30});setSaving(false);onNotice('Đã lưu ghi nhớ riêng trong 30 ngày. Có thể thu hồi trong mục Ghi nhớ.');});}}>
      <label>Tiêu đề ghi nhớ<input value={title} onChange={event=>setTitle(event.target.value)} maxLength={160} required /></label>
      <label>Nội dung cần giữ<textarea value={body} onChange={event=>setBody(event.target.value)} maxLength={2000} rows={3} required /></label>
      <p className={styles.meta}>Chỉ tài khoản của bạn được sử dụng. Nguồn và quyền được kiểm tra lại khi đọc.</p>
      <div className={styles.actions}><button type="submit" disabled={busy}>Xác nhận lưu 30 ngày</button><button type="button" onClick={()=>setSaving(false)}>Bỏ qua</button></div>
    </form>}
  </div>;
}

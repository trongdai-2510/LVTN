'use client';
import { apiClient } from '@/lib/api-client';
import type { NiaWorkflow } from './nia.types';
import styles from './nia.module.css';
import {readablePlanText, toolLabels} from './niaPresentation';
export function niaActivityLabel(flow:NiaWorkflow) {
  const activities:Record<string,string>={operations_work_detail:'Đang đọc yêu cầu và phần còn vướng',media_apply_matches:'Đang đối chiếu và xử lý các tệp đã khớp',media_batch:'Đang kiểm tra những tệp chưa hoàn tất',product_search:'Đang tìm sản phẩm phù hợp',product_detail:'Đang đọc thông tin sản phẩm',variant_specs:'Đang đọc thông số kỹ thuật',variant_technical_facts:'Đang đối chiếu nguồn thông số',variant_list:'Đang đối chiếu các model trong danh mục',product_revision_resolution:'Đang so sánh với nội dung đang dùng',product_revision_resolve:'Đang áp dụng phần thay đổi đã kiểm tra',media_prepare_link:'Đang chuẩn bị gán tệp vào đúng sản phẩm',action_apply:'Đang lưu thay đổi',import_preview:'Đang kiểm tra dữ liệu của lô nhập',contact_detail:'Đang đọc yêu cầu khách gửi',quote_items:'Đang kiểm tra sản phẩm trong yêu cầu báo giá',content_get_draft:'Đang đọc nội dung trang',content_create_draft:'Đang tạo và lưu trang nháp',content_save:'Đang lưu nội dung theo quyền của bạn'};
  const active = flow.activity?.tool_name;
  if (active) return activities[active] ?? toolLabels[active] ?? 'Đang kiểm tra dữ liệu';
  const last = flow.evidence.at(-1);
  if (last?.tool_name === 'content_get_draft' && flow.context?.work_source === 'page_content')
    return 'Đã đọc trang. Đang đối chiếu nội dung với yêu cầu của bạn…';
  const label = last && toolLabels[last.tool_name];
  return label ? `Đang tổng hợp kết quả · ${label}` : 'Đang đọc yêu cầu…';
}
export function NiaProgress({flow,busy,perform,refresh,onNotice}:{flow:NiaWorkflow;busy:boolean;perform:(action:()=>Promise<void>)=>Promise<boolean>;refresh:()=>Promise<void>;onNotice:(text:string)=>void}) {
  if(!flow.plan&&!flow.resumable&&!['running','awaiting_confirmation'].includes(flow.status))return null;
  if(flow.status==='running'&&!flow.plan&&!flow.resumable)return null;
  const labels:Record<string,string> = {running:'Đang thực hiện',paused:'Đã tạm dừng',partial:'Hoàn tất một phần',awaiting_confirmation:'Chờ bạn xác nhận',completed:'Đã hoàn tất',failed:'Chưa hoàn tất',cancelled:'Đã hủy'};
  return <div className={styles.taskProgress}>
    {(flow.plan || flow.resumable || ['running','awaiting_confirmation'].includes(flow.status)) && <>
      <p className={styles.meta} role="status">{labels[flow.status] ?? flow.status}</p>
      {flow.plan && <details><summary>Kế hoạch công việc · {flow.plan.steps.filter(step=>step.status==='completed').length}/{flow.plan.steps.length} bước</summary>
        <p>{readablePlanText(flow.plan.objective,flow.evidence)}</p><ol>{flow.plan.steps.map(step=><li key={step.id} data-state={step.status}><span>{readablePlanText(step.title,flow.evidence)}</span><small>{step.status==='completed'?'Đã kiểm tra':step.status==='blocked'?'Cần bổ sung':'Chờ thực hiện'}</small></li>)}</ol>
        {flow.plan.hypotheses.length>0 && <details><summary>Những điểm cần xác minh</summary><ul>{flow.plan.hypotheses.map((item,index)=><li key={index}><span>{readablePlanText(item.question,flow.evidence)}</span><small>{item.status==='supported'?'Có nguồn hỗ trợ':item.status==='rejected'?'Nguồn không hỗ trợ':'Chưa đủ bằng chứng'}</small></li>)}</ul></details>}
      </details>}
      {flow.status==='awaiting_confirmation'&&<p className={styles.meta}>Các thay đổi đang chờ bạn xác nhận; chưa được áp dụng.</p>}
      {flow.resumable && <button type="button" disabled={busy} onClick={()=>void perform(async()=>{await apiClient.post(`/song-thanh/nia/workflows/${flow.id}/resume`);await refresh();onNotice('Đã tiếp tục từ kết quả được lưu.');})}>{flow.error_code==='NIA_UNVERIFIED_SOURCE'?'Kiểm tra lại kết quả':'Tiếp tục công việc'}</button>}
    </>}
  </div>;
}

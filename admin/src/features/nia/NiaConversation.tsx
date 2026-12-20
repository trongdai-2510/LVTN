'use client';

import { Copy, CheckCircle2, AlertTriangle } from '@/components/icons';
import { apiClient } from '@/lib/api-client';
import type { NiaDetail, NiaEvidence, NiaWorkflow,NiaMediaReply } from './nia.types';
import { NiaEvidencePanel } from './NiaEvidencePanel';
import { toolLabels,questionLabel } from './niaPresentation';
import { NiaProgress } from './NiaProgress';
import { NiaMediaWorkState,mediaWorkStates,mediaQuestionFiles } from './NiaMediaWorkState';
import {NiaAnswer} from './NiaAnswer';
import {canReadOperationsSource} from '@/features/operations/operations.types';
import { NiaProposalSelection } from './NiaProposalSelection';
import { NiaProposalCard } from './NiaProposalCard';
import { editableNiaResources } from './niaCapabilities';
import styles from './nia.module.css';

const root = '/song-thanh/nia';
function failureMessage(code: string) {
  if(code==='NIA_READ_ONLY')return 'Yêu cầu này đang ở chế độ tìm thông tin. Chọn “Chỉnh sửa nội dung” và nói rõ thay đổi cần thực hiện để NIA làm tiếp.';
  if(code==='NIA_MEDIA_REPLY_STALE')return 'Chưa gán tệp vì tệp hoặc sản phẩm nhận đã thay đổi. Mở lại tiến độ hiện tại để xác nhận đúng tệp và model; các phần đã lưu được giữ lại.';
  if(code==='NIA_UNVERIFIED_SOURCE')return 'NIA đã đọc dữ liệu nhưng chưa kiểm chứng được nguồn của câu trả lời. Kết quả đã lưu được giữ lại; chọn “Kiểm tra lại kết quả” để tiếp tục phần trả lời.';
  if (code === 'NIA_BUDGET_EXCEEDED') return 'NIA đã dừng vì chạm hạn mức xử lý và giữ lại tiến độ. Bạn có thể tiếp tục từ phần đã làm; nếu vẫn dừng ngay, quản trị viên cần kiểm tra hạn mức dịch vụ.';
  if (code === 'NIA_CONTEXT_LIMIT') return 'Nguồn dữ liệu quá lớn để đọc trong một lượt. NIA cần chia nhỏ phạm vi kiểm tra.';
  if(code==='PRODUCT_REVISION_COMMIT_FAILED')return 'Chưa công bố được bản sửa vì kết quả lưu chưa đầy đủ. Bước công bố đã được hủy; bản đang công bố giữ nguyên.';
  if(['NIA_STALE_EVIDENCE','NIA_STALE_PROPOSAL'].includes(code))return 'Dữ liệu đã đổi trong lúc xử lý. Hãy gửi lại yêu cầu để NIA đọc dữ liệu mới.';
  if(code==='AUTH_FORBIDDEN')return 'Tài khoản hiện tại không còn quyền thực hiện bước này. Cần người có quyền xử lý hoặc duyệt thay đổi.';
  if(code==='AI_API_ERROR')return 'Chưa kết nối được dịch vụ AI. Tiến độ đã lưu được giữ lại; hãy thử lại sau.';
  if(code==='NIA_TOOL_LIMIT')return 'Công việc còn bước chưa xong. Tiếp tục để NIA xử lý phần còn lại từ tiến độ đã lưu.';
  if(code==='NIA_WORK_REMAINING')return 'NIA chưa kiểm tra hết các công việc đã giao. Chọn Tiếp tục công việc để xử lý phần còn lại; các phần đã làm được giữ lại.';
  if (code === 'AI_CONFIG_INVALID') return 'Backend thiếu cấu hình API hợp lệ. Cần quản trị viên kiểm tra cấu hình dịch vụ.';
  if (code === 'AI_RATE_LIMIT') return 'Nhà cung cấp AI đang giới hạn lượt gọi. Công việc được giữ lại; hãy thử lại sau.';
  if (code === 'AI_MALFORMED') return 'Dịch vụ AI trả về phản hồi chưa đọc được. Tiến độ đã lưu được giữ lại; chọn Tiếp tục công việc để thử lại từ phần đang làm.';
  if (code === 'AI_OUTPUT_LIMIT') return 'Phản hồi của dịch vụ AI bị cắt trước khi viết xong. Tiến độ đã lưu được giữ lại; chọn Tiếp tục công việc để xử lý tiếp.';
  if (code === 'AI_TOOL_CALL_MISSING') return 'Dịch vụ AI chưa trả lời gọi công cụ làm việc dù đã được cấp công cụ. NIA đã dừng và giữ tiến độ; cần kiểm tra khả năng gọi công cụ của kết nối/model AI, không cần cấp lại quyền tài khoản.';
  if (code === 'AI_TIMEOUT') return 'Dịch vụ AI phản hồi quá chậm. Nội dung và tiến độ đã lưu vẫn được giữ lại.';
  if (code === 'AI_LIVE_DISABLED') return 'Kết nối AI đang tắt. Hãy kiểm tra cấu hình dịch vụ.';
  return 'NIA gặp lỗi xử lý và chưa hoàn tất việc này. Kiểm tra các thay đổi đã lưu bên dưới trước khi thử lại.';
}
export function NiaConversation({ detail, permissions, busy, perform, refresh, onNotice, onSelect, onRetry,onReply }: {
  detail: NiaDetail; permissions: string[]; busy: boolean;
  perform: (action: () => Promise<void>) => Promise<boolean>;
  refresh: () => Promise<void>; onNotice: (message: string) => void;
  onRetry: (question: string, context?: NiaWorkflow['context']) => void;
  onReply:(question:string,context:NiaWorkflow['context'],reply:NiaMediaReply)=>Promise<boolean>;
  onSelect: (resource: string, id: string, label: string) => void;
}) {
  const canSelect = (resource: string) => editableNiaResources(permissions).some(item=>item===resource);
  const proposals=detail.proposals.filter(proposal=>proposal.required_permissions.every(code=>permissions.includes(code)));
  const completed=proposals.filter(proposal=>proposal.status!=='pending');
  const latestChange=completed.at(-1);
  const history=completed.slice(0,-1);
  const superseded = new Set<string>();
  const attempts = new Map<string,NiaWorkflow[]>();
  detail.workflows.forEach((flow,index)=>{
    if(flow.status!=='failed')return;
    const later=detail.workflows.slice(index+1).find(next=>next.question===flow.question&&['completed','awaiting_confirmation'].includes(next.status));
    if(later){superseded.add(flow.id);attempts.set(later.id,[...(attempts.get(later.id)??[]),flow]);}
  });
  return <>
    {detail.workflows.filter(flow=>!superseded.has(flow.id)).map((flow) => {
      const canRead = (item: NiaEvidence) => item.required_permissions.every((code) => permissions.includes(code));
      const hidden = flow.evidence.some((item) => !canRead(item));
      const result = hidden ? { kind: 'insufficient', answer: 'Quyền truy cập đã thay đổi. Hãy tra cứu lại dữ liệu bạn được phép xem.',details:undefined,next_step:undefined } : flow.result;
      const sources = flow.evidence.filter(canRead);
      const media=hidden?[]:mediaWorkStates(sources);
      const current=flow.id===detail.workflows.at(-1)?.id;
      const canReply=current&&flow.context?.read_only!==true&&!flow.needs_refresh&&Boolean(result)&&!['running','cancelled','failed'].includes(flow.status);
      return <article key={flow.id} className={styles.turn}>
        <div className={styles.userMessage}><span className="sr-only">Bạn</span>{!hidden&&flow.work_context&&canReadOperationsSource(permissions,flow.work_context.source_module)&&<strong className={styles.turnWorkTitle}>{flow.work_context.title}</strong>}<p>{questionLabel(flow.question)}</p></div>
        <div className={styles.replyIdentity}><strong>NIA</strong>{result?.answer.startsWith('Mock NIA') && <span className={styles.badge}>Phản hồi thử nghiệm</span>}</div>
        {!hidden && <NiaProgress flow={flow} busy={busy} perform={perform} refresh={refresh} onNotice={onNotice} />}
        {!hidden&&<NiaMediaWorkState states={media} workflowId={flow.id} followUp={flow.result?.follow_up} context={flow.context} preferredFile={flow.question.match(/^Thông tin bổ sung cho tệp ([^\n:]+):/)?.[1]} canReply={canReply} busy={busy} onReply={onReply}/>}
        {result&&<NiaAnswer answer={result.answer} details={result.details} nextStep={current&&!flow.needs_refresh?result.next_step:null} compact={!flow.needs_refresh&&media.some(state=>mediaQuestionFiles(state).length>0)} detailed={/chi tiết|phân tích/i.test(flow.question)}/>}
        {(flow.needs_refresh || hidden) && <p className={styles.warning}>Thông tin cần được tra cứu lại trước khi sử dụng.</p>}
        {flow.status==='cancelled'?<p className={styles.meta}>Yêu cầu đã kết thúc. Các thay đổi đã lưu được giữ lại.</p>:flow.error_code && <p role="alert" className={styles.error}>{failureMessage(flow.error_code)}{!flow.resumable&&flow.error_code!=='NIA_READ_ONLY'&&<button type="button" disabled={busy} className={styles.retryMessage} onClick={() => onRetry(flow.question, flow.context)}>Gửi lại câu này</button>}</p>}
        {attempts.has(flow.id)&&<details className={styles.previousAttempts}><summary>{attempts.get(flow.id)!.length} lần thử trước</summary><ul>{attempts.get(flow.id)!.map(attempt=><li key={attempt.id}>{failureMessage(attempt.error_code??'')}</li>)}</ul></details>}
        {sources.length > 0 && <details className={styles.sources}><summary>Nguồn tham khảo ({sources.length})</summary><div>{sources.map((item) => <NiaEvidencePanel key={item.evidence_id} item={item} onSelect={onSelect} canSelect={canSelect} />)}{flow.steps.length > 0 && <details className={styles.execution}><summary>Chi tiết xử lý</summary><ul>{flow.steps.map((step) => <li key={step.id}>{toolLabels[step.tool_name] ?? 'Tra cứu dữ liệu'} · {step.status === 'completed' ? 'Hoàn tất' : 'Chưa hoàn tất'}</li>)}</ul></details>}</div></details>}
        {result && <div className={styles.responseActions}>
          <button type="button" aria-label="Sao chép câu trả lời" onClick={() => void perform(async () => { await navigator.clipboard.writeText(result.answer); onNotice('Đã sao chép.'); })}><Copy size={16} /></button>
          <button type="button" disabled={busy} aria-label="Câu trả lời hữu ích" onClick={() => void perform(async () => { await apiClient.post(`${root}/workflows/${flow.id}/feedback`, { rating: 'helpful' }); onNotice('Đã lưu phản hồi.'); })}><CheckCircle2 size={16} /></button>
          <button type="button" disabled={busy} aria-label="Báo câu trả lời cần kiểm tra" onClick={() => void perform(async () => { await apiClient.post(`${root}/workflows/${flow.id}/feedback`, { rating: 'incorrect' }); onNotice('Đã ghi nhận phản hồi.'); })}><AlertTriangle size={16} /></button>
        </div>}
      </article>;
    })}
    <NiaProposalSelection proposals={detail.proposals.filter(p=>p.required_permissions.every(code=>permissions.includes(code)))} busy={busy} perform={perform} refresh={refresh} onNotice={onNotice} />
    {proposals.filter(proposal=>proposal.status==='pending').map((proposal) => <NiaProposalCard key={proposal.id} proposal={proposal} permissions={permissions} busy={busy} perform={perform} refresh={refresh} onNotice={onNotice} />)}
    {latestChange&&<NiaProposalCard proposal={latestChange} permissions={permissions} busy={busy} perform={perform} refresh={refresh} onNotice={onNotice}/>}
    {history.length>0&&<details className={styles.sources}><summary>Thay đổi trước đó ({history.length})</summary>{history.map(proposal=><NiaProposalCard key={proposal.id} proposal={proposal} permissions={permissions} busy={busy} perform={perform} refresh={refresh} onNotice={onNotice}/>)}</details>}
  </>;
}

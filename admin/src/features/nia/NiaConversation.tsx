'use client';

import { Copy, CheckCircle2, AlertTriangle } from '@/components/icons';
import { apiClient } from '@/lib/api-client';
import type { NiaDetail, NiaEvidence, NiaWorkContext, NiaWorkflow,NiaMediaReply,NiaProposal } from './nia.types';
import { NiaEvidencePanel } from './NiaEvidencePanel';
import { toolLabels,questionLabel,proposalTurn,workForTurn } from './niaPresentation';
import { NiaCurrentActivity } from './NiaCurrentActivity';
import { NiaProgress } from './NiaProgress';
import { NiaMediaWorkState,mediaWorkStates,mediaQuestionFiles } from './NiaMediaWorkState';
import {NiaAnswer} from './NiaAnswer';
import {workQuestionLabel} from '@/features/operations/workGuidance';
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
  if(code==='VALIDATION_ERROR'||code==='NIA_UNVERIFIED_TARGET')return 'NIA chưa xác định được dữ liệu hợp lệ để tiếp tục. Hãy kiểm tra tên mục, mã sản phẩm hoặc tệp đang chọn rồi thử lại.';
  if(code==='NIA_COMMIT_UNVERIFIED')return 'Không xác minh được kết quả lưu. Hệ thống đã hủy bước cập nhật này.';
  if(code==='AI_API_ERROR')return 'Chưa kết nối được dịch vụ AI. Tiến độ đã lưu được giữ lại; hãy thử lại sau.';
  if(code==='NIA_TOOL_LIMIT')return 'Công việc còn bước chưa xong. Tiếp tục để NIA xử lý phần còn lại từ tiến độ đã lưu.';
  if(code==='NIA_WORK_REMAINING')return 'NIA chưa kiểm tra hết các công việc đã giao. Chọn Tiếp tục công việc để xử lý phần còn lại; các phần đã làm được giữ lại.';
  if (code === 'AI_CONFIG_INVALID') return 'Backend thiếu cấu hình API hợp lệ. Cần quản trị viên kiểm tra cấu hình dịch vụ.';
  if (code === 'AI_RATE_LIMIT') return 'Nhà cung cấp AI đang giới hạn lượt gọi. Công việc được giữ lại; hãy thử lại sau.';
  if (code === 'AI_MALFORMED') return 'Dịch vụ AI trả về phản hồi chưa đọc được. Tiến độ đã lưu được giữ lại; chọn Tiếp tục công việc để thử lại từ phần đang làm.';
  if (code === 'AI_OUTPUT_LIMIT') return 'Phản hồi của dịch vụ AI bị cắt trước khi viết xong. Tiến độ đã lưu được giữ lại; chọn Tiếp tục công việc để xử lý tiếp.';
  if (code === 'AI_TOOL_CALL_MISSING') return 'NIA chưa gọi được công cụ. Bạn thử tiếp tục công việc. Nếu lỗi lặp lại, hãy nhờ quản trị viên kiểm tra kết nối AI.';
  if (code === 'AI_TIMEOUT') return 'Dịch vụ AI phản hồi quá chậm. Nội dung và tiến độ đã lưu vẫn được giữ lại.';
  if (code === 'AI_LIVE_DISABLED') return 'Kết nối AI đang tắt. Hãy kiểm tra cấu hình dịch vụ.';
  return 'NIA chưa hoàn tất việc này. Bạn kiểm tra phần đã lưu trong lượt này trước khi thử lại nhé.';
}
export function NiaConversation({ currentWork, detail, permissions, busy, perform, refresh, onNotice, onSelect, onRetry,onReply,onRespond }: {
  detail: NiaDetail; permissions: string[]; busy: boolean;
  perform: (action: () => Promise<void>) => Promise<boolean>;
  refresh: () => Promise<void>; onNotice: (message: string) => void;
  currentWork: NiaWorkContext | null;
  onRespond: (flow: NiaWorkflow) => void;
  onRetry: (question: string, context?: NiaWorkflow['context']) => void;
  onReply:(question:string,context:NiaWorkflow['context'],reply:NiaMediaReply)=>Promise<boolean>;
  onSelect: (resource: string, id: string, label: string) => void;
}) {
  const canSelect = (resource: string) => editableNiaResources(permissions).some(item=>item===resource);
  const proposals=detail.proposals.filter(proposal=>proposal.required_permissions.every(code=>permissions.includes(code)));
  const superseded = new Set<string>();
  const attempts = new Map<string,NiaWorkflow[]>();
  detail.workflows.forEach((flow,index)=>{
    if(flow.status!=='failed')return;
    const later=detail.workflows.slice(index+1).find(next=>next.question===flow.question&&next.context?.id===flow.context?.id&&next.context?.work_id===flow.context?.work_id&&['completed','awaiting_confirmation'].includes(next.status));
    if(later){superseded.add(flow.id);attempts.set(later.id,[...(attempts.get(later.id)??[]),flow]);}
  });
  const turns = detail.workflows.filter(flow => !superseded.has(flow.id));
  const byTurn = new Map(turns.map(flow => [flow.id, [] as NiaProposal[]]));
  const previous: NiaProposal[] = [];
  for (const proposal of proposals) {
    const owner = proposalTurn(proposal, turns);
    const group = owner ? byTurn.get(owner) : undefined;
    (group ?? previous).push(proposal);
  }
  const card = (proposal: NiaProposal) => (
    <NiaProposalCard key={proposal.id} proposal={proposal} permissions={permissions}
      busy={busy} perform={perform} refresh={refresh} onNotice={onNotice} />
  );
  const changes = (items: NiaProposal[] = []) => {
    if (!items.length) return null;
    const pending = items.filter(item => item.status === 'pending');
    const completed = items.filter(item => item.status !== 'pending');
    const latest = completed.pop();
    return <>
      {pending.length > 0 && <NiaProposalSelection proposals={pending} busy={busy} perform={perform} refresh={refresh} onNotice={onNotice} />}
      {pending.map(card)}
      {latest && card(latest)}
      {completed.length > 0 && <details className={styles.sources}>
        <summary>Thay đổi khác trong lượt này ({completed.length})</summary>{completed.map(card)}
      </details>}
    </>;
  };
  return <>
    {previous.length > 0 && <details className={styles.sources} open={previous.some(item => item.status === 'pending')}>
      <summary>Thay đổi trước đó ({previous.length})</summary>
      <NiaProposalSelection proposals={previous} busy={busy} perform={perform} refresh={refresh} onNotice={onNotice} />
      {previous.map(card)}
    </details>}
    {turns.map((flow) => {
      const canRead = (item: NiaEvidence) => item.required_permissions.every((code) => permissions.includes(code));
      const hidden = flow.evidence.some((item) => !canRead(item));
      const result = hidden ? { kind: 'insufficient', answer: 'Quyền truy cập đã thay đổi. Hãy tra cứu lại dữ liệu bạn được phép xem.',details:undefined,next_step:undefined } : flow.result;
      const sources = flow.evidence.filter(canRead);
      const media=hidden?[]:mediaWorkStates(sources);
      const current=flow.id===detail.workflows.at(-1)?.id;
      const canReply=current&&flow.context?.read_only!==true&&!flow.needs_refresh&&Boolean(result)&&!['running','cancelled','failed'].includes(flow.status);
      const work = current ? currentWork : workForTurn(flow, permissions);
      const showMedia = !(current && work?.source_module === 'media' && media.length === 1 &&
        media[0].id === flow.context?.id && media[0].counts.unfinished === 0 && result && !media[0].processed);
      const question = workQuestionLabel(questionLabel(flow.question), work);
      const nextStep = current && !hidden && !flow.needs_refresh && !['running','failed','cancelled','paused'].includes(flow.status) ? result?.next_step : null;
      return <article key={flow.id} className={styles.turn} data-current-turn={current || undefined}>
        <div className={styles.userMessage}><span className="sr-only">Bạn</span><p>{question}</p></div>
        <div className={styles.replyIdentity}><strong>NIA</strong>{result?.answer.startsWith('Mock NIA') && <span className={styles.badge}>Phản hồi thử nghiệm</span>}</div>
        {!hidden && flow.status === 'running' && <NiaCurrentActivity flow={flow} permissions={permissions} />}
        {!hidden && <NiaProgress flow={flow} busy={busy} perform={perform} refresh={refresh} onNotice={onNotice} />}
        {!hidden&&showMedia&&<NiaMediaWorkState states={media} workflowId={flow.id} followUp={flow.result?.follow_up} context={flow.context} preferredFile={flow.question.match(/^Thông tin bổ sung cho tệp ([^\n:]+):/)?.[1]} canReply={canReply} busy={busy} onReply={onReply}/>}
        {result&&<NiaAnswer answer={result.answer} details={result.details} nextStep={nextStep} onRespond={!busy && nextStep ? () => onRespond(flow) : undefined} compact={!flow.needs_refresh&&media.some(state=>mediaQuestionFiles(state).length>0)} detailed={/chi tiết|phân tích/i.test(flow.question)}/>}
        {!current && result?.next_step && !hidden && !flow.needs_refresh && !media.length &&
          <p className={styles.meta}>{result.next_step}</p>}
        {(flow.needs_refresh || hidden) && <p className={styles.warning}>Thông tin cần được tra cứu lại trước khi sử dụng.</p>}
        {flow.status==='cancelled'?<p className={styles.meta}>Yêu cầu đã kết thúc. Các thay đổi đã lưu được giữ lại.</p>:flow.error_code && <p role="alert" className={styles.error}>{failureMessage(flow.error_code)}{!flow.resumable&&flow.error_code!=='NIA_READ_ONLY'&&<button type="button" disabled={busy} className={styles.retryMessage} onClick={() => onRetry(flow.question, flow.context)}>Gửi lại câu này</button>}</p>}
        {attempts.has(flow.id)&&<details className={styles.previousAttempts}><summary>{attempts.get(flow.id)!.length} lần thử trước</summary><ul>{attempts.get(flow.id)!.map(attempt=><li key={attempt.id}>{failureMessage(attempt.error_code??'')}</li>)}</ul></details>}
        {changes(byTurn.get(flow.id))}
        {sources.length > 0 && <details className={styles.sources}><summary>Nguồn tham khảo ({sources.length})</summary><div>{sources.map((item) => <NiaEvidencePanel key={item.evidence_id} item={item} onSelect={onSelect} canSelect={canSelect} />)}{flow.steps.length > 0 && <details className={styles.execution}><summary>Chi tiết xử lý</summary><ul>{flow.steps.map((step) => <li key={step.id}>{toolLabels[step.tool_name] ?? 'Tra cứu dữ liệu'} · {step.status === 'completed' ? 'Hoàn tất' : 'Chưa hoàn tất'}</li>)}</ul></details>}</div></details>}
        {result && <div className={styles.responseActions} role="group" aria-label="Thao tác với câu trả lời">
          <button type="button" aria-label="Sao chép câu trả lời" onClick={() => void perform(async () => { await navigator.clipboard.writeText([result.answer, nextStep].filter(Boolean).join('\n\n')); onNotice('Đã sao chép.'); })}><Copy size={16} />Sao chép</button>
          <button type="button" disabled={busy} aria-label="Hữu ích" onClick={() => void perform(async () => { await apiClient.post(`${root}/workflows/${flow.id}/feedback`, { rating: 'helpful' }); onNotice('Đã lưu phản hồi.'); })}><CheckCircle2 size={16} />Hữu ích</button>
          <button type="button" disabled={busy} aria-label="Báo lỗi câu trả lời" onClick={() => void perform(async () => { await apiClient.post(`${root}/workflows/${flow.id}/feedback`, { rating: 'incorrect' }); onNotice('Đã ghi nhận phản hồi.'); })}><AlertTriangle size={16} />Báo lỗi</button>
        </div>}
      </article>;
    })}
  </>;
}

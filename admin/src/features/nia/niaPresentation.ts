import {canReadOperationsSource} from '../operations/operations.types';
import {mediaBatchLabel} from '../mediaAssistant/mediaBatchLabel';
import type { NiaProposal, NiaWorkflow, NiaWorkContext } from './nia.types';

export const NIA_PAGE_SAVED = 'nia-page-saved';
export const NIA_OPEN_PAGE = 'nia-open-page';

export function newerPageSave(result: NiaProposal['result'], id: string, version: string) {
  return result?.page_content_id === id && !result.no_changes_needed &&
    result.state !== 'pending_review' && result.review_status !== 'rejected' &&
    Date.parse(result.updated_at ?? '') > Date.parse(version);
}

export type NiaResource = 'product' | 'variant' | 'contact' | 'quote' | 'customer' | 'import' | 'file' | 'content' | 'media' | 'audit' | 'project' | 'service';
export type NiaRecord = { id: string; label: string; secondary?: string };

export const resources: Record<NiaResource, { label: string; endpoint: string }> = {
  product: { label: 'Sản phẩm', endpoint: '/song-thanh/product-groups' },
  variant: { label: 'Model sản phẩm', endpoint: '/song-thanh/product-variants' },
  contact: { label: 'Liên hệ', endpoint: '/song-thanh/contacts' },
  quote: { label: 'Yêu cầu báo giá', endpoint: '/song-thanh/quotes' },
  customer: { label: 'Khách hàng', endpoint: '/song-thanh/customers' },
  import: { label: 'Lô nhập dữ liệu', endpoint: '/song-thanh/import-batches' },
  file: { label: 'Tệp', endpoint: '/song-thanh/files' },
  content: { label: 'Trang nội dung', endpoint: '/song-thanh/page-contents' },
  project:{label:'Dự án',endpoint:'/song-thanh/projects'},
  service:{label:'Dịch vụ',endpoint:'/song-thanh/services'},
  media: { label: 'Đợt xử lý tài liệu', endpoint: '/song-thanh/media-batches' },
  audit: { label: 'Hoạt động hệ thống', endpoint: '/song-thanh/audit-logs' }
};

export const toolLabels: Record<string, string> = {
  content_create_draft:'Tạo trang nháp',
  content_save:'Lưu nội dung trang',
  navigation_find: 'Tìm chức năng quản trị', permission_explain: 'Quyền truy cập của tôi',
  import_field_preview: 'Đối chiếu từng trường', import_pending_groups:'Nhóm đang chờ nhập', import_pending_variants:'Model đang chờ nhập',
  import_prepare_conflict:'Chuẩn bị xử lý xung đột',import_prepare_apply:'Chuẩn bị áp dụng lô nhập',media_apply_matches:'Kết quả xử lý đợt ảnh',media_prepare_link:'Chuẩn bị gán tệp',task_plan:'Kế hoạch công việc',tools_discover:'Chọn công cụ phù hợp',
  product_search: 'Tìm sản phẩm', product_detail: 'Thông tin sản phẩm', product_revisions: 'Các bản sửa sản phẩm',
  product_revision_resolution:'Phần thay đổi còn thiếu',product_revision_resolve:'Kết quả xử lý thay đổi',
  variant_list: 'Tìm model sản phẩm', variant_specs: 'Thông số của model', variant_technical_facts: 'Thông số đã kiểm chứng',
  contact_search: 'Tìm liên hệ', contact_detail: 'Nội dung một liên hệ', quote_search: 'Tìm yêu cầu báo giá', quote_items: 'Sản phẩm trong báo giá',
  customer_search: 'Tìm khách hàng', customer_profile: 'Hồ sơ khách hàng', customer_contacts: 'Liên hệ của khách hàng', customer_quotes: 'Báo giá của khách hàng',
  import_list: 'Tìm lô nhập', import_preview: 'Nội dung lô nhập', import_conflicts: 'Xung đột trong lô nhập', import_readiness: 'Điều kiện còn thiếu của lô nhập', import_apply_preview: 'Xem trước kết quả nhập',
  file_list: 'Tìm tệp', file_metadata: 'Thông tin tệp', media_batches: 'Tìm đợt xử lý tài liệu', media_batch: 'Kết quả xử lý tài liệu',
  content_menu_items:'Mục trong menu website', content_banners:'Banner trên website',
  content_get_draft: 'Nội dung một trang', knowledge_search: 'Tìm trong nội dung đã duyệt', project_search: 'Tìm dự án', service_search: 'Tìm dịch vụ', project_detail:'Nội dung dự án',service_detail:'Nội dung dịch vụ',
  dashboard_metrics: 'Lượt xem website', product_metrics: 'Báo cáo sản phẩm', operations_metrics: 'Báo cáo công việc', operations_overview: 'Việc cần ưu tiên', operations_work:'Công việc đã kiểm tra', operations_work_detail:'Công việc đang hỗ trợ', action_apply:'Kết quả thực hiện',
  contact_request_metrics: 'Báo cáo liên hệ', quote_request_metrics: 'Báo cáo yêu cầu báo giá', audit_search: 'Tìm hoạt động hệ thống', audit_detail: 'Chi tiết một hoạt động'
};
// Page saves also exist in conversations created before proposal links were recorded.
export function proposalTurn(proposal: NiaProposal, turns: NiaWorkflow[]) {
  if (proposal.workflow_id) return proposal.workflow_id;
  const result = proposal.result;
  const matches = turns.filter(turn => turn.evidence.some(source => {
    if (!source.data || typeof source.data !== 'object') return false;
    const data = source.data as Record<string, unknown>;
    if (source.tool_name === 'action_apply') return data.proposal_id === proposal.id;
    if (!result?.page_content_id || data.page_content_id !== result.page_content_id) return false;
    if (source.tool_name === 'content_create_draft') return !result.updated_at && !result.change_id;
    if (source.tool_name !== 'content_save') return false;
    return result.change_id ? data.change_id === result.change_id
      : !data.change_id && !!result.updated_at && data.updated_at === result.updated_at;
  }));
  return matches.length === 1 ? matches[0].id : undefined;
}

export function workForTurn(flow: NiaWorkflow | undefined, permissions: string[], pending?: NiaWorkContext): NiaWorkContext | null {
  if (!flow || flow.evidence.some(row => !row.required_permissions.every(code => permissions.includes(code)))) return null;
  const { context } = flow;
  // Only pin the requested record. A general search can read several unrelated tasks.
  const work = flow.work_context ?? (flow.status === 'running' ? pending : null);
  if (work && context?.work_id && context.work_source === work.source_module &&
      context.work_id === work.source_record_id && canReadOperationsSource(permissions, work.source_module)) return work;
  if (context?.resource === 'media' && context.id && flow.status === 'running' &&
      pending?.source_module === 'media' && context.id === pending.source_record_id &&
      canReadOperationsSource(permissions, 'media')) return pending;
  if (context?.resource !== 'media' || !context.id || !canReadOperationsSource(permissions, 'media')) return null;
  for (const source of flow.evidence) {
    if (!['media_batch','media_apply_matches'].includes(source.tool_name)) continue;
    const batch = (source.data as {batch?:{id:string;batch_name?:string;created_at?:string}} | null)?.batch;
    if (batch?.id === context.id) {
      const title = mediaBatchLabel({id: batch.id,batch_name:batch.batch_name ?? null,created_at:batch.created_at ?? '',import_batch_id:null,status:''});
      return {title,source_module:'media',route:'/media?batch_id='+encodeURIComponent(batch.id)};
    }
  }
  return null;
}

export function questionLabel(question:string){
  if (question.startsWith('Tìm thông tin: ')) return question.slice('Tìm thông tin: '.length);
  if(question.startsWith('Đọc dữ liệu: '))return toolLabels[question.slice('Đọc dữ liệu: '.length)]??'Tra cứu dữ liệu';
  if(!question.startsWith('Thông tin bổ sung cho tệp '))return question;
  return question.replace('Thông tin bổ sung cho tệp ','').replace(/\nHãy kiểm tra lại nguồn và tiếp tục xử lý tệp này khi đủ căn cứ; nếu vẫn thiếu, hỏi rõ một thông tin cần bổ sung\.$/,'').replace(/\s*\(tham chiếu [0-9a-f-]{36}\)/gi,'');
}

export const toolTargets: Record<string, NiaResource> = {
  product_detail: 'product', product_revisions: 'product', variant_specs: 'variant', variant_technical_facts: 'variant',
  contact_detail: 'contact', quote_items: 'quote', customer_profile: 'customer', customer_contacts: 'customer', customer_quotes: 'customer',
  import_preview: 'import', import_conflicts: 'import', import_readiness: 'import', import_apply_preview: 'import',
  file_metadata: 'file', media_batch: 'media', content_get_draft: 'content', audit_detail: 'audit',project_detail:'project',service_detail:'service'
};

export function toolGroup(name: string) {
  if (name === 'operations_overview') return 'Công việc';
  if (name.endsWith('_metrics')) return 'Thống kê và báo cáo';
  if (/^(product|variant)_/.test(name)) return 'Sản phẩm và model';
  if (/^(contact|quote|customer)_/.test(name)) return 'Khách hàng và yêu cầu';
  if (/^(file|media|import)_/.test(name)) return 'Tệp và nhập dữ liệu';
  if (/^(content|knowledge|project|service)_/.test(name)) return 'Nội dung website';
  return 'Hệ thống';
}

export function recordLabel(row: Record<string, unknown>) {
  return String(row.name ?? row.model_code ?? row.variant_name ?? row.full_name ?? row.title ?? row.original_filename ?? row.batch_name ?? row.label ?? row.action ?? 'Mục chưa có tên');
}

const states: Record<string, string> = {
  active: 'Đang hoạt động', inactive: 'Tạm ngưng', new: 'Mới', in_progress: 'Đang xử lý', done: 'Đã xử lý', spam: 'Spam', invalid: 'Không hợp lệ',
  draft: 'Bản nháp', pending_review: 'Chờ duyệt', approved: 'Đã duyệt', rejected: 'Từ chối', published: 'Đã công bố', unpublished: 'Chưa công bố',
  completed: 'Hoàn tất', cancelled: 'Đã hủy', pending: 'Chờ xử lý', failed: 'Chưa hoàn tất', created: 'Mới tạo', validated: 'Đã kiểm tra', ready_to_apply: 'Sẵn sàng nhập'
  ,unmatched:'Chưa khớp sản phẩm',applied:'Đã gán',skipped:'Đã bỏ qua',analyzed:'Đã phân tích',blocked:'Cần bổ sung'
};
export function statusLabel(value: unknown) { return typeof value === 'string' ? states[value] ?? 'Chưa cập nhật' : 'Chưa cập nhật'; }

const fields: Record<string, string> = { title:'Tiêu đề', short_description: 'Mô tả sản phẩm', description: 'Mô tả', note_text: 'Ghi chú', note: 'Ghi chú', internal_note: 'Ghi chú', status: 'Trạng thái', assigned_to: 'Người phụ trách', attribute_name: 'Thuộc tính', attribute_value: 'Giá trị', add_if_missing: 'Thêm khi chưa có', name: 'Tên', display_name: 'Tên', value: 'Giá trị' };
export function fieldLabel(value: string) { return fields[value] ?? 'Nội dung'; }
export function readablePlanText(value:string,sources:Array<{data:unknown}>){
  const names=new Map<string,string>();
  for(const source of sources){const row=source.data&&typeof source.data==='object'?source.data as Record<string,unknown>:{};
    if(typeof row.source_record_id==='string'&&typeof row.title==='string')names.set(row.source_record_id.toLowerCase(),row.title);
    const batch=row.batch&&typeof row.batch==='object'?row.batch as Record<string,unknown>:{};
    if(typeof batch.id==='string'&&typeof batch.batch_name==='string')names.set(batch.id.toLowerCase(),batch.batch_name);
  }
  return value.replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\b/gi,id=>names.get(id.toLowerCase())??'').replace(/\s+/g,' ').trim()||'Kiểm tra công việc';
}
export function displayValue(value: unknown, field?: string): string {
  if (value == null || value === '') return 'Chưa có';
  if (typeof value === 'boolean') return value ? 'Có' : 'Không';
  if (typeof value !== 'object') return field === 'status' ? statusLabel(value) : String(value);
  if (Array.isArray(value)) return value.map((item) => displayValue(item)).join('\n');
  return Object.entries(value).map(([key, item]) => `${fieldLabel(key)}: ${displayValue(item, key)}`).join('\n');
}

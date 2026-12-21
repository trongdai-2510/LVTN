import type { MediaAppliedResult } from '../mediaIntake/mediaProductChanges';
import type { MediaIntakeService } from '../mediaIntake/mediaIntakeService';

type Batch = Awaited<ReturnType<MediaIntakeService['getBatch']>>;
type Candidate={groupId:string;variantId:string;groupName:string;variantName:string;evidence:unknown};
export const batchViews = ['unfinished', 'duplicates', 'all'] as const;
type BatchView = typeof batchViews[number];

function outcome(item: Batch['items'][number]) {
  if (item.status !== 'applied') return item.status === 'skipped' ? 'skipped' : 'unfinished';
  const results: MediaAppliedResult[] = Array.isArray(item.applied_result) ? item.applied_result : [];
  if (!results.length) return 'unknown';
  if (results.some(r => r.revision_id && r.review_status !== 'published')) return 'needs_review';
  if (results.every(r => !r.revision_id && (r.duplicate === true || r.added === false))) return 'duplicate';
  return 'added';
}

export function requestedMediaFile(question: string) {
  const files = question.match(/[^\s“”"'<>/\\:,!?]+\.(?:png|jpe?g|webp|avif|gif|pdf)\b/giu);
  return files?.length === 1 && files[0].length <= 120 ? files[0] : undefined;
}

export function mediaBatchSource(detail: Batch, query?: string, limit = 10, page=1, view?: BatchView) {
  const unfinished = detail.items.filter(item => !['applied','skipped'].includes(item.status));
  const q=query?.trim().toLocaleLowerCase('vi');
  // The summary always covers the batch, independently of the selected page or filename filter.
  const outcomes = view ? detail.items.map(outcome) : [];
  const duplicates = detail.items.filter((_, index) => outcomes[index] === 'duplicate');
  const pool = view === 'duplicates' ? duplicates : view === 'all' || q ? detail.items : unfinished;
  const matches = q ? pool.filter(item => `${item.original_filename} ${item.source_path}`.toLocaleLowerCase('vi').includes(q)) : pool;
  const offset=(page-1)*limit,selected=matches.slice(offset,offset+limit);
  return { batch: detail.batch, counts: { total: detail.items.length, unfinished: unfinished.length,
    applied: detail.items.filter(item=>item.status==='applied').length, skipped: detail.items.filter(item=>item.status==='skipped').length,suggested:unfinished.filter(item=>item.status==='suggested').length },
    matched_items: matches.length, returned_items: selected.length, is_complete: selected.length===matches.length,
    pagination:{page,page_size:limit,total:matches.length,next_page:offset+selected.length<matches.length?page+1:null},
    scope: view === 'duplicates' ? 'duplicates' : q ? 'filename_search' : view === 'all' ? 'all_items' : 'unfinished_items',
    // Older saved reads omit view. Keep their fingerprints stable when replaying history.
    ...(view ? { outcomes: {
      added: outcomes.filter(x => x === 'added').length,
      duplicates: duplicates.length,
      duplicate_filenames: duplicates.slice(0, 20).map(item => item.original_filename),
      needs_review: outcomes.filter(x => x === 'needs_review').length,
      unknown: outcomes.filter(x => x === 'unknown').length
    }, file_results: (q || view !== 'unfinished' ? selected : detail.items.slice(0,limit))
      .map(item => ({filename:item.original_filename, outcome:outcome(item)})) } : {}),
    items:selected.map(item=>({id:item.id,file_id:item.file_id,original_filename:item.original_filename,source_path:item.source_path,
      mime_type:item.mime_type,status:item.status,error_message:item.error_message,
      candidates:(Array.isArray(item.candidates)?item.candidates:[]).slice(0,3).map((candidate:Candidate)=>({product_group_id:candidate.groupId,product_variant_id:candidate.variantId,
        product_group_name:candidate.groupName,variant_name:candidate.variantName,evidence:candidate.evidence})),
      decision:item.decision,applied_result:item.applied_result,
      observed_codes:item.local_analysis&&typeof item.local_analysis==='object'&&'observed_codes' in item.local_analysis?item.local_analysis.observed_codes:[] })),
    next_step:view && !unfinished.length
      ? 'Đã kiểm tra hết lượt. Báo số gán mới, trùng, bỏ qua, bản sửa cần kiểm tra và kết quả chưa rõ theo counts và outcomes. Không yêu cầu mở danh sách. Dùng view=duplicates hoặc all để tự xem từng tệp khi cần.'
      : 'Khi được giao làm hết, dùng media_apply_matches cho các ảnh có gợi ý; backend tự đối chiếu đầy đủ model, ảnh trùng và quyền, không cần model gọi riêng cho từng tệp. Với tệp chưa khớp, đọc tên/mã để tìm sản phẩm; thiếu nguồn thì hỏi cụ thể. Khi chỉ kiểm tra, đọc tiếp next_page; sau khi gán, đọc lại trang 1 vì danh sách chưa xong đã thay đổi.' };
}

import type { MediaIntakeService } from '../mediaIntake/mediaIntakeService';

type Batch = Awaited<ReturnType<MediaIntakeService['getBatch']>>;
type Candidate={groupId:string;variantId:string;groupName:string;variantName:string;evidence:unknown};
export function mediaBatchSource(detail: Batch, query?: string, limit = 10) {
  const unfinished = detail.items.filter(item => !['applied','skipped'].includes(item.status));
  const q=query?.trim().toLocaleLowerCase('vi');
  const matches=q?detail.items.filter(item=>`${item.original_filename} ${item.source_path}`.toLocaleLowerCase('vi').includes(q)):unfinished;
  const selected=matches.slice(0,limit);
  return { batch: detail.batch, counts: { total: detail.items.length, unfinished: unfinished.length,
    applied: detail.items.filter(item=>item.status==='applied').length, skipped: detail.items.filter(item=>item.status==='skipped').length },
    matched_items: matches.length, returned_items: selected.length, is_complete: selected.length===matches.length,
    scope:q?'filename_search':'unfinished_items',
    items:selected.map(item=>({id:item.id,file_id:item.file_id,original_filename:item.original_filename,source_path:item.source_path,
      mime_type:item.mime_type,status:item.status,error_message:item.error_message,
      candidates:(Array.isArray(item.candidates)?item.candidates:[]).slice(0,3).map((candidate:Candidate)=>({product_group_id:candidate.groupId,product_variant_id:candidate.variantId,
        product_group_name:candidate.groupName,model_code:candidate.variantName,evidence:candidate.evidence})),
      decision:item.decision,applied_result:item.applied_result,
      observed_codes:item.local_analysis&&typeof item.local_analysis==='object'&&'observed_codes' in item.local_analysis?item.local_analysis.observed_codes:[] })),
    next_step:'Đọc tên tệp hoặc mã trong đường dẫn để tìm sản phẩm. Chỉ chuẩn bị gán khi đã đọc đúng ID và có bằng chứng; thiếu nguồn thì hỏi người dùng. Phần không trả về chưa được kiểm tra.' };
}

import type { MediaIntakeService } from '../mediaIntake/mediaIntakeService';

type Batch = Awaited<ReturnType<MediaIntakeService['getBatch']>>;
type Candidate={groupId:string;variantId:string;groupName:string;variantName:string;evidence:unknown};
export function mediaBatchSource(detail: Batch, query?: string, limit = 10,page=1) {
  const unfinished = detail.items.filter(item => !['applied','skipped'].includes(item.status));
  const q=query?.trim().toLocaleLowerCase('vi');
  const matches=q?detail.items.filter(item=>`${item.original_filename} ${item.source_path}`.toLocaleLowerCase('vi').includes(q)):unfinished;
  const offset=(page-1)*limit,selected=matches.slice(offset,offset+limit);
  return { batch: detail.batch, counts: { total: detail.items.length, unfinished: unfinished.length,
    applied: detail.items.filter(item=>item.status==='applied').length, skipped: detail.items.filter(item=>item.status==='skipped').length,suggested:unfinished.filter(item=>item.status==='suggested').length },
    matched_items: matches.length, returned_items: selected.length, is_complete: selected.length===matches.length,
    pagination:{page,page_size:limit,total:matches.length,next_page:offset+selected.length<matches.length?page+1:null},
    scope:q?'filename_search':'unfinished_items',
    items:selected.map(item=>({id:item.id,file_id:item.file_id,original_filename:item.original_filename,source_path:item.source_path,
      mime_type:item.mime_type,status:item.status,error_message:item.error_message,
      candidates:(Array.isArray(item.candidates)?item.candidates:[]).slice(0,3).map((candidate:Candidate)=>({product_group_id:candidate.groupId,product_variant_id:candidate.variantId,
        product_group_name:candidate.groupName,variant_name:candidate.variantName,evidence:candidate.evidence})),
      decision:item.decision,applied_result:item.applied_result,
      observed_codes:item.local_analysis&&typeof item.local_analysis==='object'&&'observed_codes' in item.local_analysis?item.local_analysis.observed_codes:[] })),
    next_step:'Khi được giao làm hết, dùng media_apply_matches cho các ảnh có gợi ý; backend tự đối chiếu đầy đủ model, ảnh trùng và quyền, không cần model gọi riêng cho từng tệp. Với tệp chưa khớp, đọc tên/mã để tìm sản phẩm; thiếu nguồn thì hỏi cụ thể. Khi chỉ kiểm tra, đọc tiếp next_page; sau khi gán, đọc lại trang 1 vì danh sách chưa xong đã thay đổi.' };
}

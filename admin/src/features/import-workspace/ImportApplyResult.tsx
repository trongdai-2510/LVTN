import Link from 'next/link';
import {Card} from '@/components/ui/Card';
import {Badge} from '@/components/ui/Badge';

export interface ImportAppliedResult{
  created_product_groups:number;created_variants:number;updated_product_groups:number;updated_variants:number;
  selected_fields:number;kept_fields:number;pending_product_revisions:Array<{product_group_id:string;product_group_name?:string;revision_id:string}>;
}
export function ImportApplyResult({result,canReadProducts}:{result:ImportAppliedResult;canReadProducts:boolean}){
  const metrics=[['Nhóm mới',result.created_product_groups],['Model mới',result.created_variants],['Bản nháp đã cập nhật',result.updated_product_groups+result.updated_variants],['Bản sửa chờ duyệt',result.pending_product_revisions.length]]as const;
  return <Card className="min-w-0 p-4 sm:p-5" aria-label="Kết quả xử lý lô nhập" role="region"><div className="flex flex-wrap items-center gap-2"><h2 className="text-base font-semibold">Đã xử lý lô nhập</h2><Badge tone="success">Hoàn tất bước import</Badge></div><p className="mt-2 text-sm text-muted-foreground">{result.selected_fields} trường được chọn · {result.kept_fields} trường giữ nguyên. Các bản sửa chờ duyệt chưa thay đổi dữ liệu đang công bố.</p><dl className="mt-4 grid grid-cols-2 gap-4 border-y border-border py-4 lg:grid-cols-4">{metrics.map(([label,count])=><div key={label} className="min-w-0"><dt className="text-xs text-muted-foreground">{label}</dt><dd className="mt-1 text-xl font-semibold tabular-nums">{count.toLocaleString('vi-VN')}</dd></div>)}</dl>{result.pending_product_revisions.length>0&&<div className="mt-4"><h3 className="text-sm font-medium">Cần duyệt để công bố</h3>{canReadProducts?<ul className="mt-2 space-y-2">{result.pending_product_revisions.map((revision,index)=><li key={revision.revision_id}><Link className="inline-flex min-h-10 items-center text-sm font-medium text-primary [overflow-wrap:anywhere] underline underline-offset-4" href={`/product-groups/${encodeURIComponent(revision.product_group_id)}?revision=${encodeURIComponent(revision.revision_id)}`}>Xem bản sửa · {revision.product_group_name||`Sản phẩm ${index+1}`}</Link></li>)}</ul>:<p className="mt-2 text-sm text-muted-foreground">Người có quyền đọc sản phẩm có thể mở các bản sửa để xử lý.</p>}</div>}</Card>;
}

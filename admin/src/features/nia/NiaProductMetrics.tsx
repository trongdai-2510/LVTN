'use client';
import Link from 'next/link';
type Row=Record<string,unknown>;
const record=(value:unknown):value is Row=>Boolean(value&&typeof value==='object'&&!Array.isArray(value));
const number=(value:unknown)=>typeof value==='number'?new Intl.NumberFormat('vi-VN').format(value):'Chưa có dữ liệu';
export function NiaProductMetrics({data}:{data:unknown}){
  if(!record(data)||!record(data.range)||!record(data.totals)||!record(data.pagination)||!Array.isArray(data.groups))return null;
  const quotes=data.quote_scope_enabled===true;
  return <section aria-label="Số liệu sản phẩm từ backend" className="my-3 min-w-0 space-y-3 rounded-md border border-border bg-panel p-3 text-sm">
    <h4 className="font-semibold">Sản phẩm · {String(data.range.from)} – {String(data.range.to)}</h4><p className="text-xs text-muted-foreground">Theo ngày tại Việt Nam · Nhóm sản phẩm chưa lưu trữ</p>
    <dl className="grid grid-cols-2 gap-3"><div><dt className="text-xs text-muted-foreground">Lượt xem đã ghi</dt><dd className="mt-1 text-lg font-semibold tabular-nums">{number(data.totals.view_count)}</dd></div><div><dt className="text-xs text-muted-foreground">Báo giá khác nhau</dt><dd className="mt-1 font-semibold tabular-nums">{quotes?number(data.totals.quote_count):'Chưa có quyền đọc báo giá'}</dd></div></dl>
    <p className="text-xs leading-5 text-muted-foreground">Đang hiển thị {number(data.groups_returned)}/{number(data.pagination.total)} nhóm. {data.is_complete===true?'Đã đủ nhóm trong phạm vi.':'Đây là bản trích; mở báo cáo sản phẩm để lọc và xem các trang còn lại.'}</p>
    <ul className="divide-y divide-border">{data.groups.filter(record).map((row,index)=><li key={typeof row.id==='string'?row.id:index} className="min-w-0 space-y-1 py-3">{typeof row.id==='string'&&/^[0-9a-f-]{36}$/i.test(row.id)?<Link href={`/product-groups/${row.id}`} className="inline-flex min-h-11 items-center font-medium text-primary underline [overflow-wrap:anywhere]">{String(row.label)}</Link>:<p>{String(row.label)}</p>}<p className="text-xs text-muted-foreground">{number(row.view_count)} lượt xem{quotes?` · ${number(row.quote_count)} báo giá khác nhau`:''}</p></li>)}</ul>
    <p className="text-xs leading-5 text-muted-foreground">Lượt xem không phải khách duy nhất; chưa đo riêng từng model. Một báo giá có thể có nhiều nhóm nên không cộng các hàng thành tổng. Không suy thành doanh thu hoặc tỷ lệ chuyển đổi người dùng.</p>
  </section>;
}

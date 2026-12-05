'use client';
import Link from 'next/link';
import {Button} from '@/components/ui/Button';

export interface ReportRequestRow{id:string;source:'contact'|'quote';title:string;status:string;assignee_name:string|null;created_at:string;first_assignment_at:string|null;route:string;}
export interface ReportRequestRows{items:ReportRequestRow[];pagination:{page:number;page_size:number;total:number};}
const sourceNames={contact:'Liên hệ / tư vấn',quote:'Yêu cầu báo giá'},statusNames:Record<string,string>={new:'Mới',in_progress:'Đang xử lý',done:'Đã hoàn tất xử lý',spam:'Spam',invalid:'Không hợp lệ'};
const number=(value:number)=>new Intl.NumberFormat('vi-VN').format(value);
const instant=(value:string|null)=>value?new Intl.DateTimeFormat('vi-VN',{dateStyle:'short',timeStyle:'short',timeZone:'Asia/Ho_Chi_Minh'}).format(new Date(value)):'Chưa có mốc đã ghi';
export function ReportRequestList({data,loading,onPage}:{data:ReportRequestRows;loading:boolean;onPage:(page:number)=>void}){
  const {page,page_size,total}=data.pagination;
  return <section aria-label="Danh sách yêu cầu trong báo cáo" className="min-w-0 border-t border-border pt-4">
    <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="text-sm font-semibold">Yêu cầu trong phạm vi báo cáo</h3><p role="status" className="text-xs text-muted-foreground">{number(total)} yêu cầu · Trang {page}/{Math.max(1,Math.ceil(total/page_size))}</p></div>
    <ul className="mt-3 divide-y divide-border">{data.items.map(item=><li key={item.source+item.id} className="grid min-w-0 gap-2 py-3 lg:grid-cols-[minmax(0,1fr)_minmax(220px,1fr)]"><div className="min-w-0"><Link href={item.route} className="font-medium text-primary underline [overflow-wrap:anywhere]">{item.title}</Link><p className="mt-1 text-xs text-muted-foreground">{sourceNames[item.source]} · {statusNames[item.status]??item.status} · {item.assignee_name??'Chưa phân công'}</p></div><dl className="grid min-w-0 grid-cols-2 gap-2 text-xs"><div><dt className="text-muted-foreground">Ngày tạo</dt><dd className="mt-1">{instant(item.created_at)}</dd></div><div><dt className="text-muted-foreground">Phân công đầu tiên</dt><dd className="mt-1">{instant(item.first_assignment_at)}</dd></div></dl></li>)}</ul>
    {!data.items.length&&<p className="mt-3 text-sm text-muted-foreground">Không có yêu cầu trong phạm vi này. Thử thay ngày hoặc bộ lọc.</p>}
    {total>page_size&&<nav aria-label="Trang yêu cầu báo cáo" className="mt-3 flex justify-between gap-3"><Button type="button" variant="secondary" disabled={loading||page<=1} onClick={()=>onPage(page-1)}>Trang trước</Button><Button type="button" variant="secondary" disabled={loading||page*page_size>=total} onClick={()=>onPage(page+1)}>Trang sau</Button></nav>}
  </section>;
}

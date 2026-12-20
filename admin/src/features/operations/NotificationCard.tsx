'use client';
import Link from 'next/link';
import { Archive, ArchiveRestore, Check, Mail, Clock, ShieldCheck, Inbox, FileText, MessageSquare, ArrowRight } from '@/components/icons';
import { formatDate } from '@/lib/formatters';
import { eventLabels,priorityLabels,notificationSourceLabels,workLabels,type NotificationItem } from './operations.types';
const securityLabels={status:'Trạng thái tài khoản',role:'Vai trò',permissions:'Quyền truy cập',password:'Mật khẩu',email:'Email đăng nhập'};

export function NotificationCard({item,busy,onChange,onOpen}:{item:NotificationItem;busy:boolean;onChange:(id:string,change:{read?:boolean;archived?:boolean})=>void;onOpen?:()=>void}) {
  const care = item.source_module==='contact'||item.source_module==='quote';
  const steps:Record<string,string>={assignee_changed:'Xem phiếu được giao',followup_due:'Mở lịch hẹn',followup_review:'Mở phiếu chờ duyệt',followup_callback:'Xem yêu cầu gọi lại',proof_returned:'Xem lý do trả lại',quote_response:'Xem phản hồi',commission_approved:'Xem hoa hồng',commission_paid:'Xem phiếu chi'};
  const action=care&&!item.source_archived?(item.work_state==='done'?'Xem kết quả':steps[item.type]??'Xem phiếu'):null;
  const readLabel=item.read_at?'Đánh dấu chưa đọc':'Đánh dấu đã đọc';
  const archiveLabel=item.archived_at?'Khôi phục thông báo':'Lưu trữ thông báo';
  const time = new Date(item.created_at);
  const today = time.toDateString() === new Date().toDateString();
  const Icon = item.mandatory ? ShieldCheck
    : item.type === 'followup_due' ? Clock
    : item.source_module === 'quote' ? FileText
    : item.source_module === 'contact' ? MessageSquare : Inbox;
  const ReadIcon=item.read_at?Mail:Check, ArchiveIcon=item.archived_at?ArchiveRestore:Archive;
  const event=eventLabels[item.type]??'Có cập nhật mới';
  const urgent=item.priority==='critical'||item.type==='followup_due';
  if(onOpen) return <article data-testid="notification-card" className={`flex gap-3 px-4 py-3 hover:bg-slate-50 focus-within:bg-slate-50 ${item.read_at?'bg-panel':'bg-sky-50/70'}`}>
    <div className={`grid size-9 shrink-0 place-items-center rounded-full ${urgent?'bg-amber-100 text-amber-900':item.source_module==='contact'?'bg-teal-50 text-teal-800':'bg-blue-50 text-blue-800'}`}><Icon size={17}/></div>
    <div className="min-w-0 flex-1">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] text-muted-foreground">
        {!item.read_at&&<span role="img" className="h-2 w-2 shrink-0 rounded-full bg-primary" aria-label="Chưa đọc"/>}
        <span>{notificationSourceLabels[item.source_module]}{item.mandatory?' · Bắt buộc':item.priority==='critical'?' · Quan trọng':''}</span>
        <time className="ml-auto shrink-0 tabular-nums" dateTime={item.created_at} title={formatDate(item.created_at)}>{time.toLocaleString('vi-VN',{hour:'2-digit',minute:'2-digit',...(today?{}:{day:'2-digit',month:'2-digit'})})}</time>
      </div>
      <Link href={item.route} onClick={()=>{if(!item.read_at&&!busy)onChange(item.id,{read:true});onOpen();}} className="group block pt-1 text-sm leading-5 [overflow-wrap:anywhere]">
        <span className={`block group-hover:underline ${item.read_at?'font-semibold':'font-bold'}`}>{item.mandatory?event:item.title}</span>
        {!item.mandatory&&<span className="block text-[13px] leading-5 text-muted-foreground">{event}</span>}
        {item.source_archived&&<span className="block text-xs">Đã lưu trữ</span>}
        <span className="inline-flex items-center gap-1.5 pt-1 text-[13px] font-semibold text-primary group-hover:underline">{action||(item.mandatory?'Xem bảo mật':'Xem chi tiết')}<ArrowRight size={14}/></span>
      </Link>
    </div>
    <div className="flex shrink-0 flex-col">
      <button type="button" disabled={busy} aria-label={readLabel} title={readLabel} onClick={()=>onChange(item.id,{read:!item.read_at})} className="grid size-10 place-items-center rounded-lg text-primary hover:bg-blue-100"><ReadIcon size={17}/></button>
      {!item.mandatory&&<button type="button" disabled={busy} aria-label={archiveLabel} title={archiveLabel} onClick={()=>onChange(item.id,{archived:!item.archived_at})} className="grid size-10 place-items-center rounded-lg text-muted-foreground hover:bg-blue-100"><ArchiveIcon size={17}/></button>}
    </div>
  </article>
  return <article className={`min-w-0 space-y-2 px-4 py-3 ${!item.read_at?'bg-primary/5':''}`} data-testid="notification-card">
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
      {!item.read_at?<span role="img" className="h-2 w-2 shrink-0 rounded-full bg-primary" aria-label="Chưa đọc"/>:null}
      <span>{notificationSourceLabels[item.source_module]}</span><span>·</span><span>{care&&item.work_state==='done'?'Đã kết thúc':priorityLabels[item.priority]}</span>{item.mandatory?<span className="rounded border border-border px-1.5 py-0.5 font-medium text-text">Bắt buộc</span>:null}
      <time dateTime={item.created_at} className="ml-auto">{formatDate(item.created_at)}</time>
    </div>
    <Link href={item.route} onClick={onOpen} className="group flex min-h-11 flex-wrap items-center justify-between gap-x-4 gap-y-1 text-sm font-semibold text-text hover:text-primary focus-visible:outline-2 focus-visible:outline-primary">
      <span className="min-w-0 flex-1 basis-44 [overflow-wrap:anywhere]">{eventLabels[item.type]??'Có cập nhật mới'} · {item.title}</span>
      {action && <span className="inline-flex shrink-0 items-center gap-1.5 text-[13px] text-primary group-hover:underline">{action}<ArrowRight size={14}/></span>}
    </Link>
    {!action&&<p className="text-xs text-muted-foreground">{workLabels[item.work_state]??item.source_status}{item.source_archived?' · Bản ghi đã lưu trữ':''}</p>}
    {item.source_module==='account'&&item.security_changes?.length?<p className="text-xs leading-5 text-muted-foreground">Đã thay đổi: {item.security_changes.map(field=>securityLabels[field]).filter(Boolean).join(', ')}.</p>:null}
    <div className="flex flex-wrap gap-3 text-xs">
      <button type="button" disabled={busy} onClick={()=>onChange(item.id,{read:!item.read_at})} className="min-h-11 sm:min-h-8 font-medium text-primary underline-offset-2 hover:underline disabled:opacity-50">{item.read_at?'Đánh dấu chưa đọc':'Đánh dấu đã đọc'}</button>
      {!item.mandatory?<button type="button" disabled={busy} onClick={()=>onChange(item.id,{archived:!item.archived_at})} className="min-h-11 sm:min-h-8 text-muted-foreground underline-offset-2 hover:underline disabled:opacity-50">{item.archived_at?'Khôi phục thông báo':'Lưu trữ thông báo'}</button>:null}
    </div>
  </article>;
}

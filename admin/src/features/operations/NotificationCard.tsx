'use client';
import Link from 'next/link';
import { useState, useRef } from 'react';
import {
  ChevronRight,
  Clock,
  ShieldCheck,
  Inbox,
  FileText,
  FileImage,
  MessageSquare,
  MoreHorizontal,
} from '@/components/icons';
import { formatDate } from '@/lib/formatters';
import { eventLabels, notificationSourceLabels, type NotificationItem } from './operations.types';
import css from './notifications.module.css';

const securityLabels = {
  status: 'Trạng thái tài khoản',
  role: 'Vai trò',
  permissions: 'Quyền truy cập',
  password: 'Mật khẩu',
  email: 'Email đăng nhập',
};
const actions: Record<string, string> = {
  schedule: 'Đã đặt lịch hẹn',
  reschedule: 'Đã đổi lịch hẹn',
  cancel_schedule: 'Đã hủy lịch hẹn',
  complete_schedule: 'Đã ghi kết quả cuộc hẹn',
  start_aftercare: 'Đã hẹn chăm sóc sau bán',
  finish_aftercare: 'Đã hoàn thành chăm sóc sau bán',
  consult: 'Đã ghi nhận tư vấn',
  close_callback: 'Đã gọi lại cho khách',
  allocate_tax: 'Đã đối chiếu hóa đơn',
  return_request: 'Cần xem đề nghị đổi trả',
  return_inspect: 'Cần duyệt kết quả kiểm hàng',
  return_accept: 'Đã tiếp nhận đổi trả',
  return_recheck: 'Cần kiểm hàng lại',
  return_reject: 'Đã từ chối đổi trả',
  return_approve: 'Đã duyệt đổi trả',
  return_invoice: 'Đã lưu chứng từ điều chỉnh',
  return_settle: 'Đã ghi nhận hoàn tiền hoặc đối trừ',
  return_finish: 'Đã bàn giao hàng',
  return_reconcile: 'Đã đối soát hoa hồng',
  price_accept: 'Đã duyệt giá',
  price_reject: 'Cần sửa giá',
  order: 'Khách đã chốt đơn',
  lost: 'Không chốt đơn',
  resolved: 'Đã kết thúc tư vấn',
  invite: 'Đã tạo lời mời đánh giá',
};

function describe(item: NotificationItem) {
  const { source_module: source, type, title, media_counts: files } = item;
  const category = notificationSourceLabels[source];
  const event = eventLabels[type] ?? 'Có cập nhật mới';
  if (source === 'account')
    return {
      heading: event,
      detail: item.security_changes?.map((field) => securityLabels[field]).join(' · ') || category,
    };
  if (source === 'media') {
    const batch = /^Ảnh\/PDF \d{1,2}:\d{2} /.test(title) ? category : title;
    let heading = event;
    if (item.retired) heading = 'Lần kiểm tra trước';
    if (files) {
      if (item.source_status === 'applied') {
        const added = Math.max(0, files.applied - files.duplicates);
        heading =
          [
            added && 'Gán mới ' + added + ' tệp',
            files.duplicates && files.duplicates + ' tệp trùng',
            files.skipped && 'Bỏ qua ' + files.skipped + ' tệp',
          ]
            .filter(Boolean)
            .join(' · ') || 'Đã xử lý tệp';
        if (!added && files.duplicates && !files.skipped)
          heading = 'Bỏ qua ' + files.duplicates + ' tệp trùng';
      } else if (!item.retired && type === 'media_attention') {
        heading =
          [
            files.unmatched && files.unmatched + ' tệp cần chọn sản phẩm',
            files.failed && files.failed + ' tệp bị lỗi',
          ]
            .filter(Boolean)
            .join(' · ') || event;
      }
    }
    return { heading, detail: batch };
  }
  const care = source === 'contact' || source === 'quote';
  const closed = item.source_archived || item.work_state === 'done';
  let heading = event;
  if (care && type === 'created') heading = source === 'quote' ? 'Yêu cầu báo giá' : 'Yêu cầu liên hệ';
  if (care && type === 'assignee_changed')
    heading = source === 'quote' ? 'Phân công báo giá' : 'Phân công liên hệ';
  if (
    item.action &&
    ['followup_updated', 'followup_review'].includes(type) &&
    Object.hasOwn(actions, item.action)
  )
    heading = actions[item.action];
  if (item.action === 'quote') heading = type === 'followup_review' ? 'Cần duyệt giá' : 'Đã lập báo giá';
  if (item.retired) {
    heading =
      type === 'followup_due'
        ? 'Lịch hẹn cũ'
        : type === 'followup_callback'
          ? 'Yêu cầu gọi lại trước đây'
          : item.action === 'quote'
            ? 'Yêu cầu duyệt giá trước đây'
            : 'Yêu cầu duyệt đơn trước đây';
  }
  const prefix = care && ['created', 'assignee_changed'].includes(type) ? '' : category;
  const status = item.source_archived ? 'Đã lưu trữ' : closed && !item.retired ? 'Đã kết thúc' : '';
  return { heading, detail: [prefix, title, status].filter(Boolean).join(' · ') };
}

const day = new Intl.DateTimeFormat('vi-VN', {
  timeZone: 'Asia/Ho_Chi_Minh',
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
});
const clock = new Intl.DateTimeFormat('vi-VN', {
  timeZone: 'Asia/Ho_Chi_Minh',
  hour: '2-digit',
  minute: '2-digit',
});
function stamp(date: Date) {
  const d = day.format(date),
    today = day.format(new Date());
  if (d === today) return clock.format(date);
  return (d.slice(-4) === today.slice(-4) ? d.slice(0, -5) : d) + ' · ' + clock.format(date);
}

type Props = {
  item: NotificationItem;
  busy: boolean;
  onChange: (id: string, change: { read?: boolean; archived?: boolean }) => void;
  onOpen?: () => void;
};

export function NotificationCard({ item, busy, onChange, onOpen }: Props) {
  const [menu, toggle] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const { heading, detail } = describe(item);
  const unread = !item.read_at && !item.retired;
  const urgent =
    !item.retired &&
    !item.source_archived &&
    item.work_state !== 'done' &&
    (item.priority === 'critical' || item.type === 'followup_due');
  const Icon =
    item.source_module === 'account'
      ? ShieldCheck
      : item.type === 'followup_due'
        ? Clock
        : item.source_module === 'media'
          ? FileImage
          : item.source_module === 'quote'
            ? FileText
            : item.source_module === 'contact'
              ? MessageSquare
              : Inbox;
  function change(body: Parameters<Props['onChange']>[1]) {
    toggle(false);
    onChange(item.id, body);
  }
  return (
    <article className={css.row} data-testid="notification-card" data-unread={unread}>
      <Link
        href={item.route}
        className={css.target}
        onClick={() => {
          if (unread) onChange(item.id, { read: true });
          onOpen?.();
        }}
      >
        <span className={css.icon} data-source={item.source_module} data-urgent={urgent}>
          <Icon size={18} />
          {unread && <i role="img" aria-label="Chưa đọc" />}
        </span>
        <span className={css.copy}>
          <strong>{heading}</strong>
          <span>{detail}</span>
        </span>
        <time dateTime={item.created_at} title={formatDate(item.created_at)}>
          {stamp(new Date(item.created_at))}
        </time>
        {item.retired && <ChevronRight size={16} />}
      </Link>
      {!item.retired && (
        <div
          className={css.actions}
          onBlur={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget)) toggle(false);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Escape' && menu) {
              e.stopPropagation();
              toggle(false);
              trigger.current?.focus();
            }
          }}
        >
          <button
            ref={trigger}
            type="button"
            title="Tùy chọn"
            aria-label={'Tùy chọn · ' + heading + ' · ' + detail}
            aria-expanded={menu}
            onClick={() => toggle(!menu)}
          >
            <MoreHorizontal size={18} />
          </button>
          {menu && (
            <div className={css.options}>
              <button type="button" disabled={busy} onClick={() => change({ read: unread })}>
                {unread ? 'Đánh dấu đã đọc' : 'Đánh dấu chưa đọc'}
              </button>
              {!item.mandatory && (
                <button type="button" disabled={busy} onClick={() => change({ archived: !item.archived_at })}>
                  {item.archived_at ? 'Khôi phục' : 'Lưu trữ'}
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </article>
  );
}

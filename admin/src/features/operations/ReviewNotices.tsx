import Link from 'next/link';
import { ArrowRight } from '@/components/icons';
import type { InboxPage } from './operations.types';

export function ReviewNotices({ items, onOpen }: { items: InboxPage['pending_reviews']; onOpen?: () => void }) {
  return items?.map(({month,revision,created_at}) => (
    <Link key={month} href={'/work?performance=' + month + '&tab=reviews'} onClick={onOpen}
      className="flex items-center justify-between gap-3 border-l-4 border-l-primary bg-blue-50 px-4 py-3 text-sm hover:bg-blue-100">
      <span className="grid gap-1">
        <span className="text-xs text-muted-foreground">
          {revision > 1 ? 'Quản lý đã cập nhật' : 'Quản lý đã gửi'} · {new Date(created_at).toLocaleDateString('vi-VN', {timeZone:'Asia/Ho_Chi_Minh'})}
        </span>
        <strong>Đánh giá tháng {month.slice(5)}/{month.slice(0,4)} của bạn</strong>
        <span className="font-medium text-primary">Xem và xác nhận đã đọc</span>
      </span>
      <ArrowRight size={16}/>
    </Link>
  ));
}

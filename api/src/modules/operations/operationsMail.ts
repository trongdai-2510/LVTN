import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { createTransport } from 'nodemailer';
import { isEmail } from 'class-validator';
import { COMPANY_INFO_TABLE } from '../website-settings/website-settings.types';
import { KnexService } from '../../db/knex.service';
import { lockEffectiveActors } from '../../common/permissions/effective-access';
import { scopedNotifications } from './operationsInbox';
import { operationsActor } from './operationsSources';

const subjects: Record<string, string> = {
  created: 'Có yêu cầu mới',
  assignee_changed: 'Bạn vừa được giao việc',
  followup_review: 'Có phiếu cần quản lý duyệt',
  followup_due: 'Đến giờ hẹn chăm sóc khách',
  followup_callback: 'Khách cần được liên hệ lại',
  quote_response: 'Khách đã phản hồi báo giá',
  commission_paid: 'Đã ghi nhận chi hoa hồng',
  commission_approved: 'Hoa hồng đã được duyệt',
  proof_returned: 'Cần bổ sung minh chứng',
  followup_updated: 'Kết quả chăm sóc vừa thay đổi',
  status_changed: 'Trạng thái yêu cầu vừa thay đổi',
};

const returns: Record<string, string> = {
  return_request: 'Có đề nghị đổi trả cần duyệt',
  return_accept: 'Đã tiếp nhận đổi trả, cần kiểm hàng',
  return_inspect: 'Cần duyệt kết quả kiểm hàng',
  return_recheck: 'Cần kiểm tra hàng lại',
  return_reject: 'Đã từ chối đề nghị đổi trả',
  return_approve: 'Đã duyệt kết quả đổi trả',
  return_invoice: 'Đã lưu chứng từ điều chỉnh',
  return_settle: 'Đã ghi nhận hoàn tiền hoặc đối trừ',
  return_finish: 'Đã hoàn tất bàn giao',
  return_reconcile: 'Đã đối soát hoa hồng sau đổi trả',
};

export function requestMailContent(
  notification: { source_module: string; source_record_id: string; type: string; action?: string },
  adminUrl: string | undefined,
) {
  const isQuote = notification.source_module === 'quote';
  const topic = isQuote ? 'Báo giá' : 'Liên hệ';
  const summary =
    returns[notification.action ?? ''] ?? subjects[notification.type] ?? 'Công việc cần theo dõi';
  const subject = 'Song Thanh · ' + topic + ' · ' + summary;
  let text =
    summary + '. Vui lòng đăng nhập trang quản trị Song Thanh và mở chuông thông báo để xem chi tiết.';
  if (adminUrl) {
    try {
      const url = new URL(adminUrl);
      if (
        (url.protocol === 'https:' ||
          (url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname))) &&
        !url.username &&
        !url.password
      ) {
        url.search = '';
        url.hash = '';
        url.pathname =
          url.pathname.replace(/\/$/, '') +
          (isQuote ? '/quotes/' : '/contacts/') +
          encodeURIComponent(notification.source_record_id);
        text = summary + '. Đăng nhập Song Thanh để mở hồ sơ được giao.\n\n' + url.href;
      }
    } catch {
      /* Keep the inbox instructions if the optional URL is malformed. */
    }
  }
  return { subject, text };
}

export function operationsTransport() {
  if (
    !process.env.SMTP_HOST ||
    !process.env.SMTP_FROM ||
    (process.env.SMTP_USER && !process.env.SMTP_PASSWORD)
  )
    throw new Error('Chưa đủ cấu hình SMTP.');
  const secure = process.env.SMTP_SECURE === 'true';
  return createTransport({
    host: process.env.SMTP_HOST,
    port: Number(process.env.SMTP_PORT || (secure ? 465 : 587)),
    secure,
    requireTLS: !secure,
    connectionTimeout: 8000,
    socketTimeout: 10000,
    disableFileAccess: true,
    disableUrlAccess: true,
    auth: process.env.SMTP_USER
      ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASSWORD }
      : undefined,
  });
}

export function mailEnabled() {
  return Boolean(
    process.env.SMTP_HOST &&
    process.env.SMTP_FROM &&
    (!process.env.SMTP_USER || process.env.SMTP_PASSWORD) &&
    process.env.OPERATIONS_EMAIL_ENABLED === 'true',
  );
}

@Injectable()
export class OperationsMail implements OnModuleInit, OnModuleDestroy {
  private timer?: NodeJS.Timeout;
  private sending?: Promise<void>;
  constructor(private readonly connection: KnexService) {}
  onModuleInit() {
    if (!mailEnabled()) return;
    const transport = operationsTransport();
    this.timer = setInterval(() => {
      if (this.sending) return;
      this.sending = this.connection.db
        .transaction(async (trx) => {
          const job = await trx('operations_notification_recipient')
            .where('email_due', '<=', trx.fn.now())
            .orderBy('email_due')
            .forUpdate()
            .skipLocked()
            .first();
          if (!job) return;
          const key = { notification_id: job.notification_id, admin_user_id: job.admin_user_id };
          const user = (await lockEffectiveActors(trx, [job.admin_user_id])).get(job.admin_user_id);
          const permitted =
            user?.status === 'active' &&
            (await scopedNotifications(trx, operationsActor(user))
              .join('business_event as event', 'event.id', 'n.event_id')
              .where('n.id', job.notification_id)
              .whereNull('r.archived_at')
              .whereNull('c.deleted_at')
              .whereNull('q.deleted_at')
              .first(
                'n.id',
                'n.type',
                'n.source_module',
                'n.source_record_id',
                trx.raw("event.payload->>'action' as action"),
              ));
          if (!permitted || !user) {
            await trx('operations_notification_recipient').where(key).update({ email_due: null });
            return;
          }
          const company =
            process.env.OPERATIONS_REPLY_TO_WEBSITE === 'true'
              ? await trx(COMPANY_INFO_TABLE)
                  .whereNull('deleted_at')
                  .orderBy('created_at', 'asc')
                  .first('email')
              : null;
          try {
            await transport.sendMail({
              replyTo: company?.email && isEmail(company.email) ? company.email : undefined,
              from: process.env.SMTP_FROM,
              to: user.email,
              messageId: '<' + job.notification_id + '.' + user.id + '@notifications.songthanh>',
              ...requestMailContent(permitted, process.env.OPERATIONS_ADMIN_URL),
            });
          } catch {
            const attempts = job.email_attempts + 1;
            await trx('operations_notification_recipient')
              .where(key)
              .update({
                email_attempts: attempts,
                email_due: attempts >= 6 ? null : new Date(Date.now() + 60000 * 2 ** attempts),
              });
            return;
          }
          await trx('operations_notification_recipient')
            .where(key)
            .update({ emailed_at: trx.fn.now(), email_due: null });
        })
        .catch(() => undefined)
        .finally(() => {
          this.sending = undefined;
        });
    }, 2000);
    this.timer.unref();
  }
  async onModuleDestroy() {
    clearInterval(this.timer);
    await this.sending;
  }
}

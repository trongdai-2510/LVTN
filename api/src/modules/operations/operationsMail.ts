import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { createTransport } from 'nodemailer';
import { KnexService } from '../../db/knex.service';
import { lockEffectiveActors } from '../../common/permissions/effective-access';
import { scopedNotifications } from './operationsInbox';
import { operationsActor } from './operationsSources';

const subjects: Record<string, string> = {
  created: 'Có yêu cầu mới',
  assignee_changed: 'Bạn vừa được giao việc',
  followup_review: 'Có minh chứng cần đối soát',
  followup_due: 'Đến giờ hẹn chăm sóc khách',
  followup_callback: 'Khách cần được liên hệ lại',
  followup_updated: 'Kết quả chăm sóc vừa thay đổi',
  status_changed: 'Trạng thái yêu cầu vừa thay đổi',
};

export function mailEnabled() {
  return Boolean(
    process.env.SMTP_HOST && process.env.SMTP_FROM && process.env.OPERATIONS_EMAIL_ENABLED === 'true',
  );
}

@Injectable()
export class OperationsMail implements OnModuleInit, OnModuleDestroy {
  private timer?: NodeJS.Timeout;
  private sending?: Promise<void>;
  constructor(private readonly connection: KnexService) {}
  onModuleInit() {
    if (!mailEnabled()) return;
    const secure = process.env.SMTP_SECURE === 'true';
    const transport = createTransport({
      host: process.env.SMTP_HOST,
      port: Number(process.env.SMTP_PORT || (secure ? 465 : 587)),
      secure,
      requireTLS: !secure,
      connectionTimeout: 8000,
      socketTimeout: 10000,
      auth: process.env.SMTP_USER
        ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASSWORD }
        : undefined,
    });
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
              .where('n.id', job.notification_id)
              .whereNull('r.archived_at')
              .whereNull('c.deleted_at')
              .whereNull('q.deleted_at')
              .first('n.id', 'n.type', 'n.source_module'));
          if (!permitted || !user) {
            await trx('operations_notification_recipient').where(key).update({ email_due: null });
            return;
          }
          const topic = permitted.source_module === 'quote' ? 'Báo giá' : 'Liên hệ';
          const summary = subjects[permitted.type] ?? 'Công việc cần theo dõi';
          try {
            await transport.sendMail({
              from: process.env.SMTP_FROM,
              to: user.email,
              messageId: '<' + job.notification_id + '.' + user.id + '@notifications.songthanh>',
              subject: 'Song Thanh · ' + topic + ' · ' + summary,
              text: 'Bạn có cập nhật mới trong công việc được giao. Vui lòng đăng nhập trang quản trị Song Thanh và mở chuông thông báo để xem chi tiết.',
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

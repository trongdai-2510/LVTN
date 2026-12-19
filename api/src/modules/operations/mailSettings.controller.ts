import { SuperAdminOnly } from '../../common/permissions/permission.decorator';
import { PermissionGuard } from '../../common/permissions/permission.guard';
import { Body, Controller, Get, Put, Post, UseGuards } from '@nestjs/common';
import { AuthGuard } from '../../common/auth/auth.guard';
import { CurrentUser } from '../../common/auth/current-user.decorator';
import type { CurrentUser as Actor } from '../../common/auth/auth.types';
import { KnexService } from '../../db/knex.service';
import { authorizeEffectiveActor } from '../../common/permissions/effective-access';
import {
  deliver,
  publicSite,
  draft,
  hasPassword,
  operationsTransport,
  problem,
  readMail,
  settingsTable,
  websiteMail,
  type Config,
} from './mailSettings';
import { previewHtml } from './mailBrand';
import { samples } from './mailTemplates';

@Controller('song-thanh/operations/mail')
@UseGuards(AuthGuard, PermissionGuard)
@SuperAdminOnly()
export class MailSettingsController {
  constructor(private readonly connection: KnexService) {}
  private async current(actor: Actor) {
    return this.connection.db.transaction(async (trx) => {
      const user = await authorizeEffectiveActor(trx, actor.id, []);
      if (!user.roles.includes('super_admin')) problem('Chỉ Super Admin được quản lý email.', 403);
      return readMail(trx);
    });
  }
  private async view(config: Config) {
    const { sender, version, display_name, enabled, customer_enabled, reply_website } = config;
    const previews = samples(publicSite());
    for (const letter of Object.values(previews)) letter.html = await previewHtml(letter.html);
    return {
      sender,
      version,
      display_name,
      enabled,
      customer_enabled,
      reply_website,
      hasPassword: hasPassword(config),
      website: await websiteMail(this.connection.db),
      host: process.env.SMTP_HOST || '',
      publicSite: publicSite(),
      samples: previews,
    };
  }
  @Get() async get(@CurrentUser() actor: Actor) {
    return this.view(await this.current(actor));
  }
  private readonly verifications = new Map<string, number[]>();
  private async verify(config: Config, actorId: string) {
    const now = Date.now();
    for (const [id, times] of this.verifications) {
      if (times.every((t) => now - t >= 60000)) this.verifications.delete(id);
    }
    const recent = (this.verifications.get(actorId) ?? []).filter((t) => now - t < 60000);
    if (recent.length >= 5) problem('Đã thử kết nối nhiều lần. Vui lòng đợi một phút.', 429);
    this.verifications.set(actorId, [...recent, now]);
    const transport = operationsTransport(config);
    try {
      await transport.verify();
    } catch {
      problem('Không kết nối được hộp thư. Kiểm tra địa chỉ gửi và mật khẩu ứng dụng.', 422);
    } finally {
      transport.close();
    }
  }
  @Post('verify') async check(@CurrentUser() actor: Actor, @Body() body: Record<string, unknown>) {
    await this.verify(draft(await this.current(actor), body), actor.id);
    return { verified: true };
  }
  private sampleAfter = 0;
  @Post('sample')
  async sample(
    @CurrentUser() actor: Actor,
    @Body() body: { version: number; kind: keyof ReturnType<typeof samples> },
  ) {
    const config = await this.current(actor);
    if (config.version !== body?.version || !config.version || !hasPassword(config))
      problem('Lưu hộp thư gửi trước khi thử.', 409);
    const letters = samples(publicSite());
    if (typeof body.kind !== 'string' || !Object.keys(letters).includes(body.kind)) problem('Chọn mẫu thư.');
    if (this.sampleAfter > Date.now()) problem('Đợi 30 giây trước khi gửi thử lại.', 429);
    this.sampleAfter = Date.now() + 30000;
    await deliver(this.connection.db, config, config.sender, letters[body.kind]);
    return { accepted: true };
  }
  @Put() async save(@CurrentUser() actor: Actor, @Body() body: Record<string, unknown>) {
    const saved = await this.current(actor);
    const next = draft(saved, body);
    if (
      body.password ||
      (next.enabled && !saved.enabled) ||
      (next.customer_enabled && !saved.customer_enabled)
    )
      await this.verify(next, actor.id);
    await this.connection.db.transaction(async (trx) => {
      const user = await authorizeEffectiveActor(trx, actor.id, []);
      if (!user.roles.includes('super_admin')) problem('Bạn không còn quyền quản lý email.', 403);
      if (saved.version === 0) {
        await trx(settingsTable).insert({ id: 1 }).onConflict('id').ignore();
      }
      const count = await trx(settingsTable)
        .where({ id: 1, version: saved.version })
        .update({ ...next, updated_at: trx.fn.now(), updated_by: actor.id });
      if (!count) problem('Cài đặt vừa thay đổi. Tải lại trang để cập nhật.', 409);
      // Audit an allowlist of changes only. Never serialize the request or encrypted credentials.
      const fields = ['sender', 'display_name', 'enabled', 'customer_enabled', 'reply_website'] as const;
      const changed: string[] = fields.filter((key) => next[key] !== saved[key]);
      if (body.password) changed.push('credential_rotated');
      const flags = (c: Config) => ({
        staff_mail_enabled: c.enabled,
        customer_enabled: c.customer_enabled,
        reply_website: c.reply_website,
      });
      await trx('audit_log').insert({
        entity_type: settingsTable,
        entity_id: '1',
        actor_id: actor.id,
        action: 'update',
        old_value: JSON.stringify(flags(saved)),
        new_value: JSON.stringify({
          ...flags(next),
          ...(body.password ? { credential_rotated: 'Đã cập nhật' } : {}),
          ...(saved.sender !== next.sender ? { sender_changed: 'Đã đổi hộp thư' } : {}),
          ...(saved.display_name !== next.display_name ? { sender_name_changed: 'Đã đổi tên' } : {}),
        }),
        changed_fields: changed,
      });
      if (!next.enabled)
        await trx('operations_notification_recipient').whereNotNull('email_due').update({ email_due: null });
    });
    return this.view(next);
  }
}

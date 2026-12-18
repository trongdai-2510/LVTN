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
import { samples } from './mailTemplates';

@Controller('song-thanh/operations/mail')
@UseGuards(AuthGuard)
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
      samples: samples(),
    };
  }
  @Get() async get(@CurrentUser() actor: Actor) {
    return this.view(await this.current(actor));
  }
  private async verify(config: Config) {
    const transport = operationsTransport(config);
    try {
      await transport.verify();
    } catch {
      problem('Không kết nối được. Kiểm tra email, mật khẩu ứng dụng và máy chủ SMTP.', 422);
    } finally {
      transport.close();
    }
  }
  @Post('verify') async check(@CurrentUser() actor: Actor, @Body() body: Record<string, unknown>) {
    await this.verify(draft(await this.current(actor), body));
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
    const letters = samples();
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
      await this.verify(next);
    await this.connection.db.transaction(async (trx) => {
      const user = await authorizeEffectiveActor(trx, actor.id, []);
      if (!user.roles.includes('super_admin')) problem('Bạn không còn quyền quản lý email.', 403);
      const count = await trx(settingsTable)
        .where({ id: 1, version: saved.version })
        .update({ ...next, updated_at: trx.fn.now(), updated_by: actor.id });
      if (!count) problem('Cài đặt vừa thay đổi. Tải lại trang để cập nhật.', 409);
      if (!next.enabled)
        await trx('operations_notification_recipient').whereNotNull('email_due').update({ email_due: null });
    });
    return this.view(next);
  }
}

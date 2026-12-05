import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { KnexService } from '../../db/knex.service';
import { NiaPolicy, requirePermissions, uuid } from '../nia/nia.policy';
import { aiError, parseAiConfig } from '../nia/ai.config';
import { MediaIntakeService } from './mediaIntakeService';

const permissions = ['ai.use', 'product_group.read', 'product_variant.read', 'file.read'];
export interface Job { id: string; batch_id: string; item_id: string; actor_id: string; request_key: string; status: string; attempt: number; error_code: string | null; lease: string; provider_snapshot: string; model_snapshot: string }

/** Durable queue. Jobs are created ONLY by an explicit authenticated analysis request. */
@Injectable()
export class MediaAiQueue implements OnModuleInit, OnModuleDestroy {
  private timer?: NodeJS.Timeout;
  private active?: { id: string; abort: AbortController; promise: Promise<void> };
  private claiming = false;
  private closing = false;
  constructor(private readonly connection: KnexService, private readonly policy: NiaPolicy, private readonly media: MediaIntakeService) {}
  onModuleInit() {
    this.timer = setInterval(() => { void this.tick().catch(() => { /* DB outage: keep durable queue; next tick retries claim only. */ }); }, 500);
    this.timer.unref();
  }
  async onModuleDestroy() {
    this.closing = true; clearInterval(this.timer); this.active?.abort.abort();
    await this.active?.promise.catch(() => {});
  }
  private async actor(id: string) { const actor = await this.policy.actor(id); requirePermissions(actor, permissions); return actor; }

  async create(batchId: string, itemId: string, actorId: string, requestKey: string) {
    batchId = uuid(batchId); itemId = uuid(itemId); requestKey = uuid(requestKey);
    const actor = await this.actor(actorId);
    const detail = await this.media.getBatch(batchId, actor);
    if (!['open', 'partially_applied'].includes(detail.batch.status) || !detail.items.some((item) => item.id === itemId && ['pending', 'suggested', 'unmatched'].includes(item.status))) throw aiError('MEDIA_ITEM_NOT_ANALYZABLE', 'File không còn đủ điều kiện phân tích.', 409);
    return this.connection.db.transaction(async (trx) => {
      await trx.raw('SELECT pg_advisory_xact_lock(hashtext(?))', [`media-ai:${actorId}`]);
      const existing = await trx<Job>('media_ai_job').where({ actor_id: actorId, request_key: requestKey }).first();
      if (existing) {
        if (existing.batch_id !== batchId || existing.item_id !== itemId) throw aiError('NIA_IDEMPOTENCY_CONFLICT', 'Mã yêu cầu đã dùng cho file khác.', 409);
        return existing;
      }
      const pending = await trx('media_ai_job').where({ actor_id: actorId }).whereIn('status', ['queued', 'running']).count('* as total').first();
      if (Number(pending?.total) >= 20) throw aiError('MEDIA_AI_QUEUE_FULL', 'Tối đa 20 file đang chờ hoặc đang phân tích mỗi người.', 429);
      const [row] = await trx('media_ai_job').insert({ id: randomUUID(), batch_id: batchId, item_id: itemId, actor_id: actorId, request_key: requestKey, ...this.providerSnapshot() }).returning('*');
      return row;
    });
  }

  async list(batchId: string, actorId: string) {
    const actor = await this.actor(actorId);
    await this.media.getBatch(uuid(batchId), actor);
    return { items: await this.connection.db('media_ai_job').where({ batch_id: batchId, actor_id: actorId }).select('id', 'item_id', 'status', 'attempt', 'error_code', 'created_at', 'finished_at').orderBy('created_at', 'desc').limit(50) };
  }
  async cancel(id: string, actorId: string) {
    await this.actor(actorId);
    const row = await this.owned(id, actorId);
    await this.connection.db('media_ai_job').where({ id: row.id }).whereIn('status', ['queued', 'running']).update({ status: 'cancelled', finished_at: this.connection.db.fn.now() });
    if (this.active?.id === id) this.active.abort.abort();
    return { id, status: (await this.owned(id, actorId)).status };
  }
  async retry(id: string, actorId: string) {
    const actor = await this.actor(actorId);
    const job = await this.owned(id, actorId);
    await this.media.getBatch(job.batch_id, actor);
    this.assertProviderUnchanged(job);
    await this.connection.db.transaction(async (trx) => {
      await trx.raw('SELECT pg_advisory_xact_lock(hashtext(?))', [`media-ai:${actorId}`]);
      const current = await trx<Job>('media_ai_job').where({ id: job.id, actor_id: actorId }).forUpdate().first();
      if (!current || current.status !== 'failed' || current.attempt >= 3) throw aiError('MEDIA_AI_RETRY_BLOCKED', 'Chỉ thử lại file lỗi, tối đa ba lần.', 409);
      const pending = await trx('media_ai_job').where({ actor_id: actorId }).whereIn('status', ['queued', 'running']).count('* as total').first();
      if (Number(pending?.total) >= 20) throw aiError('MEDIA_AI_QUEUE_FULL', 'Tối đa 20 file đang chờ hoặc đang phân tích mỗi người.', 429);
      await trx('media_ai_job').where({ id: job.id }).update({ status: 'queued', attempt: current.attempt + 1, error_code: null, lease: null, started_at: null, finished_at: null });
    });
    return this.owned(id, actorId);
  }
  async revisions(batchId: string, itemId: string, actorId: string) {
    const actor = await this.actor(actorId);
    const detail = await this.media.getBatch(uuid(batchId), actor);
    if (!detail.items.some((item) => item.id === uuid(itemId))) throw aiError('NOT_FOUND', 'Không tìm thấy file trong đợt.', 404);
    return { items: await this.connection.db('media_analysis_revision').where({ item_id: itemId }).select('id', 'analysis', 'provenance', 'created_at', 'job_id', 'actor_id').orderBy('created_at', 'desc').limit(20) };
  }
  private async owned(id: string, actorId: string): Promise<Job> {
    const row = await this.connection.db<Job>('media_ai_job').where({ id: uuid(id), actor_id: actorId }).first();
    if (!row) throw aiError('NOT_FOUND', 'Không tìm thấy công việc phân tích của bạn.', 404);
    return row;
  }
  private async tick() {
    if (this.closing || this.active || this.claiming) return;
    this.claiming = true;
    let job: Job | undefined;
    try {
      job = await this.connection.db.transaction(async (trx) => {
        await trx('media_ai_job').where({ status: 'running' }).where('started_at', '<', new Date(Date.now() - 120_000)).update({ status: 'failed', error_code: 'MEDIA_AI_INTERRUPTED', finished_at: trx.fn.now() });
        const pending = await trx<Job>('media_ai_job').where({ status: 'queued' }).orderBy('created_at', 'asc').forUpdate().skipLocked().first();
        if (!pending) return undefined;
        const lease = randomUUID();
        await trx('media_ai_job').where({ id: pending.id }).update({ status: 'running', lease, started_at: trx.fn.now() });
        return { ...pending, lease };
      });
    } finally { this.claiming = false; }
    if (!job || this.closing) return;
    const abort = new AbortController();
    const promise = this.process(job, abort.signal);
    this.active = { id: job.id, abort, promise };
    try { await promise; } finally { this.active = undefined; }
  }
  private async process(job: Job, signal: AbortSignal) {
    try {
      // A queued mock request must never turn into a paid request after a configuration change.
      this.assertProviderUnchanged(job);
      const actor = await this.actor(job.actor_id);
      await this.media.analyzeItemLocally(job.batch_id, job.item_id, actor, signal, job.id, job.lease);
      await this.actor(job.actor_id);
      await this.connection.db('media_ai_job').where({ id: job.id, status: 'running', lease: job.lease }).update({ status: 'completed', finished_at: this.connection.db.fn.now() });
    } catch (error) {
      const code = signal.aborted ? 'AI_CANCELLED' : error && typeof error === 'object' && 'code' in error ? String(error.code).slice(0, 80) : 'MEDIA_AI_FAILED';
      await this.connection.db('media_ai_job').where({ id: job.id, status: 'running', lease: job.lease }).update({ status: signal.aborted ? 'cancelled' : 'failed', error_code: code, finished_at: this.connection.db.fn.now() });
    }
  }

  private providerSnapshot() {
    const config = parseAiConfig(process.env);
    return { provider_snapshot: config.provider, model_snapshot: config.provider === 'mock' ? 'mock-deterministic' : config.model };
  }
  private assertProviderUnchanged(job: Job) {
    const current = this.providerSnapshot();
    if (job.provider_snapshot !== current.provider_snapshot || job.model_snapshot !== current.model_snapshot) throw aiError('MEDIA_AI_PROVIDER_CHANGED', 'Cấu hình AI đã thay đổi. Hãy tạo yêu cầu phân tích mới.', 409);
  }
}

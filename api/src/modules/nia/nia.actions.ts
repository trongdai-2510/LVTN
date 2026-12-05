import { lockEffectiveActors } from '../../common/permissions/effective-access';
import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Knex } from 'knex';
import { KnexService } from '../../db/knex.service';
import { LogicUserReferenceRepository } from '../../common/users/logic-user-reference.repository';
import { ContactRepository } from '../contact/contact.repository';
import { ContactService } from '../contact/contact.service';
import { QuoteRepository } from '../quote/quote.repository';
import { QuoteService } from '../quote/quote.service';
import { ProductGroupRepository } from '../product-group/product-group.repository';
import { ProductGroupService } from '../product-group/product-group.service';
import { FileService } from '../file/file.service';
import { FileRepository } from '../file/file.repository';
import { MediaAiQueue } from '../mediaIntake/mediaAiQueue';
import { MediaIntakeService } from '../mediaIntake/mediaIntakeService';
import { MediaIntakeRepository } from '../mediaIntake/mediaIntakeRepository';
import { LocalMediaAnalysis } from '../mediaIntake/localMediaAnalysis';
import { AiGateway } from './ai.provider';
import { TechnicalDocumentRepository } from '../technical-document/technical-document.repository';
import { aiError } from './ai.config';
import { fingerprint, minimize, NiaPolicy, requirePermissions, uuid } from './nia.policy';
import {lockTechnicalRuleCatalog} from '../technical-specs/technicalRuleLock';
import {normalizeVariantAttributeAction,prepareVariantAttribute,readVariantAttributeTarget,confirmVariantAttribute,assertVariantPreviewLive,safeVariantPreview,type VariantAttributeAction} from './nia.variant-actions';

export interface ActionSpec {
  resource: 'contact' | 'quote' | 'product' | 'media' | 'variant';
  target_id: string;
  operation: 'status' | 'assignment' | 'note' | 'description' | 'analysis' | 'attribute';
  value: string | number | null | VariantAttributeAction;
}
export interface Proposal {
  id: string; conversation_id: string; actor_id: string; idempotency_key: string;
  spec: ActionSpec; fingerprint: string; preview: unknown; required_permissions: string[];
  status: 'pending' | 'completed' | 'cancelled'; result: unknown; expires_at: Date | string;
}
const statuses = ['new', 'in_progress', 'done', 'spam', 'invalid'];

export function normalizeAction(raw: ActionSpec): { spec: ActionSpec; permissions: string[]; table: string } {
  if (!raw || Object.keys(raw).some(key=>!['resource','target_id','operation','value'].includes(key)) || !['contact', 'quote', 'product', 'media','variant'].includes(raw.resource) || !['status', 'assignment', 'note', 'description', 'analysis','attribute'].includes(raw.operation)) throw aiError('NIA_ACTION_INVALID', 'Thao tác không được hỗ trợ.', 400);
  const spec = { resource: raw.resource, target_id: uuid(raw.target_id), operation: raw.operation, value: raw.value };
  if(raw.resource==='variant'){
    if(raw.operation!=='attribute')throw aiError('NIA_ACTION_INVALID','NIA chỉ đề xuất sửa đúng một thuộc tính của model.',400);
    spec.value=normalizeVariantAttributeAction(spec.target_id,raw.value);
    return{spec,permissions:['ai.use','product_variant.read','product_variant.update'],table:'product_variant'};
  }
  if (raw.resource === 'media') {
    if (raw.operation !== 'analysis') throw aiError('NIA_ACTION_INVALID', 'NIA chỉ tạo yêu cầu phân tích nội dung có xác nhận.', 400);
    spec.value = uuid(raw.value);
    return { spec, permissions: ['ai.use', 'product_group.read', 'product_variant.read', 'file.read'], table: 'media_intake_item' };
  }
  if (raw.resource === 'product') {
    if (raw.operation !== 'description' || typeof raw.value !== 'string' || !raw.value.trim() || raw.value.length > 2000) throw aiError('NIA_ACTION_INVALID', 'Chỉ hỗ trợ nháp mô tả sản phẩm.', 400);
    spec.value = raw.value.trim();
    return { spec, permissions: ['ai.use', 'product_group.read', 'product_group.update'], table: 'product_group' };
  }
  if (raw.operation === 'attribute' || raw.operation === 'description' || raw.operation === 'analysis' || (raw.operation === 'status' && (typeof raw.value !== 'string' || !statuses.includes(raw.value))) ||
    (raw.operation === 'assignment' && raw.value !== null && (!Number.isSafeInteger(raw.value) || Number(raw.value) < 1 || Number(raw.value) > 2_147_483_647)) ||
    (raw.operation === 'note' && (typeof raw.value !== 'string' || !raw.value.trim() || raw.value.length > 2000))) throw aiError('NIA_ACTION_INVALID', 'Giá trị thao tác không hợp lệ.', 400);
  if (raw.operation === 'note') spec.value = String(raw.value).trim();
  return { spec, permissions: ['ai.use', `${raw.resource}.read`, raw.operation === 'note' ? `${raw.resource}_note.create` : `${raw.resource}.${raw.operation === 'assignment' ? 'assign' : 'update_status'}`], table: `${raw.resource}_request` };
}

@Injectable()
export class NiaActions {
  constructor(private readonly connection: KnexService, private readonly policy: NiaPolicy) {}

  async prepare(conversationId: string, actorId: string, raw: ActionSpec, requestKey: string): Promise<Proposal> {
    conversationId = uuid(conversationId);
    requestKey = uuid(requestKey);
    const action = normalizeAction(raw);
    return this.connection.db.transaction(async (trx) => {
      const user = await this.policy.actor(actorId, trx);
      requirePermissions(user, action.permissions);
      await this.conversation(trx, conversationId, actorId);
      // Serialize the unique idempotency scope before reading/inserting a proposal.
      await trx.raw('SELECT pg_advisory_xact_lock(hashtext(?))', [`nia:${actorId}:${uuid(requestKey)}`]);
      const existing = await trx<Proposal>('nia_action_proposal').where({ actor_id: actorId, idempotency_key: requestKey }).first();
      if (existing) {
        if (existing.conversation_id !== conversationId || fingerprint(existing.spec) !== fingerprint(action.spec)) throw aiError('NIA_IDEMPOTENCY_CONFLICT', 'Mã thao tác đã được dùng cho nội dung khác.', 409);
        return existing;
      }
      const variant=action.spec.resource==='variant'?await prepareVariantAttribute(trx,actorId,action.spec.target_id,action.spec.value as VariantAttributeAction,requestKey):null;
      const target = variant?variant.target:await this.target(trx, action, user);
      if (!target) throw aiError('NOT_FOUND', 'Không tìm thấy bản ghi đang hoạt động.', 404);
      const key = action.spec.operation === 'assignment' ? 'assigned_to' : action.spec.operation === 'description' ? 'short_description' : action.spec.operation;
      const [proposal] = await trx('nia_action_proposal').insert({
        id: randomUUID(), conversation_id: conversationId, actor_id: actorId, idempotency_key: requestKey,
        ...(variant?{expires_at:trx.raw("least(clock_timestamp()+interval '15 minutes',?::timestamptz)",[variant.expires_at])}:{}),
        spec: action.spec, fingerprint: fingerprint(target), required_permissions: JSON.stringify(action.permissions),
        preview: variant?.preview??{ field: action.spec.resource === 'media' ? 'Phân tích nội dung file' : key,
          before: action.spec.operation === 'note' ? null : target[key] ?? null, after: action.spec.resource === 'media' ? 'Xếp đúng file đã chọn vào hàng chờ phân tích' : action.spec.value,
          warning: action.spec.resource === 'product' && target.publish_status === 'published' ? 'Chỉ lưu bản sửa chờ duyệt; bản đang công bố giữ nguyên. NIA không tự duyệt hoặc công bố bản sửa.' : action.spec.resource === 'media' ? 'Chỉ tạo job sau khi xác nhận. Kết quả phân tích vẫn cần bạn kiểm tra trước khi gán file.' : action.spec.operation === 'note' ? 'Chỉ ghi chú nội bộ; không gửi thông báo cho khách.' : action.spec.operation === 'status' && action.spec.value === 'done' ? 'Đã xử lý yêu cầu; không ghi nhận bán hàng/doanh thu.' : 'Xác nhận sẽ thay đổi bản ghi.' }
      }).returning('*');
      return proposal;
    });
  }

  async confirm(id: string, actorId: string) {
    return this.connection.db.transaction(async (trx) => {
      const candidate = await trx<Proposal>('nia_action_proposal').where({ id: uuid(id), actor_id: actorId }).first('spec');
      const candidateAction=candidate?normalizeAction(candidate.spec):null;
      if (candidateAction?.spec.operation === 'assignment') {
        const recipient = candidateAction.spec.value == null ? null : await trx('admin_user').where({ logic_user_id: candidateAction.spec.value }).first('id');
        await lockEffectiveActors(trx, [actorId, ...(recipient ? [recipient.id] : [])]);
      }
      const user = await this.policy.actor(actorId, trx);
      // Match bulk/rule writers: actor grants -> rule catalog -> job/source.
      if(candidateAction?.spec.resource==='variant')await lockTechnicalRuleCatalog(trx,'read');
      const proposal = await trx<Proposal>('nia_action_proposal').where({ id: uuid(id), actor_id: actorId }).forUpdate().first();
      if (!proposal) throw aiError('NOT_FOUND', 'Không tìm thấy đề xuất của bạn.', 404);
      requirePermissions(user, proposal.required_permissions);
      await this.conversation(trx, proposal.conversation_id, actorId);
      if (proposal.status === 'completed') return { id, status: 'completed', replayed: true };
      if (proposal.status !== 'pending' || new Date(proposal.expires_at).getTime() <= Date.now()) throw aiError('NIA_PROPOSAL_EXPIRED', 'Đề xuất đã hủy hoặc hết hạn.', 409);
      const action = normalizeAction(proposal.spec);
      const target = action.spec.resource==='variant'?await readVariantAttributeTarget(trx,actorId,proposal.preview):await this.target(trx, action, user);
      if (!target || fingerprint(target) !== proposal.fingerprint) throw aiError('NIA_STALE_PROPOSAL', 'Dữ liệu đã thay đổi. Hãy tạo đề xuất mới và xem lại.', 409);
      // Business repositories run nested transactions/savepoints on this SAME connection.
      // The proposal, original business mutation and audit either all commit or all rollback.
      const connection = { db: trx } as unknown as KnexService;
      const logicUsers = new LogicUserReferenceRepository(connection);
      let result: unknown;
      let jobId: string | null = null;
      let revisionId: string | null = null;
      let variantOutcome:Awaited<ReturnType<typeof confirmVariantAttribute>>|null=null;
      if(action.spec.resource==='variant'){
        variantOutcome=await confirmVariantAttribute(trx,actorId,action.spec.target_id,proposal.preview);
        result=variantOutcome;revisionId=variantOutcome.revision_id??null;
      } else if (action.spec.resource === 'media') {
        const media = new MediaIntakeService(new MediaIntakeRepository(connection, new TechnicalDocumentRepository(connection)), logicUsers,
          new LocalMediaAnalysis(new FileService(new FileRepository(connection)), new AiGateway()));
        const queue = new MediaAiQueue(connection, new NiaPolicy(connection), media);
        const job = await queue.create(String(action.spec.value), action.spec.target_id, actorId, proposal.id);
        result = job; jobId = job.id;
      } else if (action.spec.resource === 'product') {
        const service = new ProductGroupService(new ProductGroupRepository(connection));
        const saved = await service.updateProductGroup(action.spec.target_id, { short_description: String(action.spec.value), expected_updated_at: new Date(target.updated_at).toISOString() }, user);
        result = saved;
        if ('revision' in saved) revisionId = saved.revision.id;
      } else {
        const service = action.spec.resource === 'contact'
          ? new ContactService(new ContactRepository(connection, logicUsers), logicUsers)
          : new QuoteService(new QuoteRepository(connection, logicUsers), logicUsers);
        if (action.spec.operation === 'status') result = await service.updateStatus(action.spec.target_id, { status: action.spec.value as 'new' | 'in_progress' | 'done' | 'spam' | 'invalid', expected_version: Number(target.version) }, user);
        else if (action.spec.operation === 'assignment') result = await service.updateAssignee(action.spec.target_id, { assigned_to: action.spec.value as number | null, expected_version: Number(target.version) }, user);
        else result = await service.createInternalNote(action.spec.target_id, { note_text: String(action.spec.value), request_key: proposal.id }, user);
      }
      // Do not retain complete customer/contact payloads in NIA action history.
      const outcome = { target_id: action.spec.target_id, operation: action.spec.operation, committed: true, ...(jobId ? { job_id: jobId, state: 'queued' } : {}), ...(revisionId ? { revision_id: revisionId, state: 'pending_review' } : {}),...(variantOutcome??{}) };
      if (!result) throw aiError('NIA_COMMIT_UNVERIFIED', 'Service không trả kết quả nghiệp vụ.');
      await trx('audit_log').insert({ id: randomUUID(), entity_type: action.table, entity_id: action.spec.target_id,
        actor_id: actorId, action: 'update', old_value: JSON.stringify({ proposal_id: id, fingerprint: proposal.fingerprint }),
        new_value: JSON.stringify({ proposal_id: id, ...outcome }), changed_fields: [action.spec.operation] });
      await trx('nia_action_proposal').where({ id }).update({ status: 'completed', result: outcome, executed_at: trx.fn.now() });
      await this.refreshWorkflow(trx, id);
      if(action.spec.resource==='variant')await assertVariantPreviewLive(trx,actorId,proposal.preview);
      const expiry=await trx('nia_action_proposal').where({id}).first(trx.raw('expires_at<=clock_timestamp() as expired'));
      if(expiry?.expired)throw aiError('NIA_PROPOSAL_EXPIRED','Đề xuất đã hết hạn trong lúc chờ; không ghi thay đổi.',409);
      return { id, status: 'completed', result: outcome, replayed: false };
    });
  }

  async cancel(id: string, actorId: string) {
    return this.connection.db.transaction(async (trx) => {
      const user = await this.policy.actor(actorId, trx);
      const proposal = await trx<Proposal>('nia_action_proposal').where({ id: uuid(id), actor_id: actorId }).forUpdate().first();
      if (!proposal) throw aiError('NOT_FOUND', 'Không tìm thấy đề xuất.', 404);
      requirePermissions(user, proposal.required_permissions);
      if (proposal.status === 'pending') await trx('nia_action_proposal').where({ id }).update({ status: 'cancelled' });
      await this.refreshWorkflow(trx, id);
      return { id, status: proposal.status === 'pending' ? 'cancelled' : proposal.status };
    });
  }

  async list(conversationId: string, actorId: string) {
    return this.connection.db.transaction(async trx=>{
      const actor = await this.policy.actor(actorId,trx);
      await this.conversation(trx, conversationId, actorId);
      const rows = await trx<Proposal>('nia_action_proposal').where({ conversation_id: conversationId, actor_id: actorId }).orderBy('created_at', 'desc').limit(50);
      const visible=rows.reverse().filter(row=>row.required_permissions.every(code=>actor.permissions.includes(code)));
      return Promise.all(visible.map(async row=>{
        if(row.spec.resource!=='variant')return{...row,preview:minimize(row.preview)};
        const result=row.result as {revision_id?:string;product_group_id?:string}|null;
        const revision=result?.revision_id?await trx('product_group_revision').where({id:result.revision_id,product_group_id:result.product_group_id}).first('status'):null;
        return{...row,preview:safeVariantPreview(row.preview),result:result?{...result,...(result.revision_id?{review_status:revision?.status??'unavailable'}:{})}:null};
      }));
    });
  }

  async conversation(db: Knex | Knex.Transaction, id: string, actorId: string) {
    const row = await db('nia_conversation').where({ id: uuid(id), owner_id: actorId }).where('expires_at', '>', db.fn.now()).first();
    if (!row) throw aiError('NOT_FOUND', 'Hội thoại không tồn tại hoặc đã hết hạn.', 404);
    return row;
  }

  private async target(trx: Knex.Transaction, action: ReturnType<typeof normalizeAction>, actor: import('../../common/auth/auth.types').CurrentUser) {
    if (action.spec.resource !== 'media') return trx(action.table).where({ id: action.spec.target_id }).whereNull('deleted_at').forUpdate().first();
    const batch = await trx('media_intake_batch').where({ id: String(action.spec.value) }).whereNull('deleted_at').forUpdate().first('status', 'import_batch_id');
    if (!batch || !['open', 'partially_applied'].includes(batch.status)) return null;
    if (batch.import_batch_id) {
      requirePermissions(actor, ['import.read']);
      if (!action.permissions.includes('import.read')) action.permissions.push('import.read');
    }
    return trx('media_intake_item').where({ id: action.spec.target_id, batch_id: String(action.spec.value) }).whereIn('status', ['pending', 'suggested', 'unmatched']).forUpdate().first();
  }

  private async refreshWorkflow(trx: Knex.Transaction, proposalId: string) {
    const executions = await trx('nia_tool_execution').where({ proposal_id: proposalId }).select('workflow_id');
    for (const { workflow_id } of executions) {
      await this.reconcileWorkflow(trx, workflow_id);
    }
  }

  async reconcileWorkflow(trx: Knex.Transaction, workflowId: string) {
    const proposals = await trx('nia_tool_execution as e').join('nia_action_proposal as p', 'p.id', 'e.proposal_id').where('e.workflow_id', workflowId).select('p.status');
    if (!proposals.length || proposals.some((row) => row.status === 'pending')) return;
    await trx('nia_workflow').where({ id: workflowId, status: 'awaiting_confirmation' }).update({ status: proposals.some((row) => row.status === 'completed') ? 'completed' : 'cancelled', finished_at: trx.fn.now() });
  }
}

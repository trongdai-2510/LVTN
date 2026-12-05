import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { KnexService } from '../../db/knex.service';
import { aiError } from './ai.config';
import { AiGateway, type AiResponse } from './ai.provider';
import { NiaActions } from './nia.actions';
import { collectRecordIds, fingerprint, minimize, NiaPolicy, requirePermissions, uuid } from './nia.policy';
import { isProposalTool, NiaTools, type Evidence } from './nia.tools';

export interface StoredResult { kind: 'draft' | 'insufficient' | 'source'; answer: string; source_ids: string[] }
interface Workflow {
  id: string; conversation_id: string; request_key: string; question: string;
  status: string; context: Record<string, unknown>; result: StoredResult | null; error_code: string | null;
  usage: { input_tokens: number; output_tokens: number }; created_at: Date; finished_at: Date | null;
}
interface Execution {
  id: string; tool_name: string; arguments: Record<string, unknown>; required_permissions: string[];
  fingerprint: string; status: string; error_code: string | null; created_at: Date;
}

@Injectable()
export class NiaService implements OnModuleDestroy {
  private readonly active = new Map<string, { actorId: string; abort: AbortController }>();
  constructor(private readonly connection: KnexService, private readonly policy: NiaPolicy,
    private readonly tools: NiaTools, private readonly actions: NiaActions, private readonly ai: AiGateway) {}

  onModuleDestroy() { for (const item of this.active.values()) item.abort.abort(); }

  async list(actorId: string) {
    await this.policy.actor(actorId);
    return { items: await this.connection.db('nia_conversation').where({ owner_id: actorId }).where('expires_at', '>', this.connection.db.fn.now()).select('id', 'title', 'created_at', 'expires_at').orderBy('created_at', 'desc').limit(50) };
  }

  async create(actorId: string, title = 'Công việc mới') {
    await this.policy.actor(actorId);
    if (typeof title !== 'string' || !title.trim() || title.length > 160) throw aiError('VALIDATION_ERROR', 'Tên hội thoại phải có 1–160 ký tự.', 400);
    const [row] = await this.connection.db('nia_conversation').insert({ id: randomUUID(), owner_id: actorId, title: minimize(title.trim()) }).returning(['id', 'title', 'created_at', 'expires_at']);
    return row;
  }

  async detail(id: string, actorId: string) {
    const actor = await this.policy.actor(actorId);
    const conversation = await this.actions.conversation(this.connection.db, id, actorId);
    const workflows = await this.connection.db<Workflow>('nia_workflow').where({ conversation_id: id }).orderBy('created_at', 'desc').limit(20);
    const readCache = new Map<string, Promise<Evidence>>();
    const items = [];
    for (const flow of workflows.reverse()) {
      const executions = await this.connection.db<Execution>('nia_tool_execution').where({ workflow_id: flow.id }).orderBy('created_at', 'asc').limit(12);
      let stale = false;
      const evidence: Evidence[] = [];
      for (const execution of executions) {
        if (execution.status !== 'completed') continue;
        if (isProposalTool(execution.tool_name)) {
          if (execution.required_permissions.some((code) => !actor.permissions.includes(code))) stale = true;
          continue;
        }
        try {
          requirePermissions(actor, execution.required_permissions);
          const cacheKey = fingerprint({ tool: execution.tool_name, args: execution.arguments });
          if (!readCache.has(cacheKey)) readCache.set(cacheKey, this.boundedTool(execution.tool_name, execution.arguments, actorId));
          const current = await readCache.get(cacheKey)!;
          if (current.fingerprint !== execution.fingerprint) stale = true;
          evidence.push({ ...current, evidence_id: execution.id });
        } catch { stale = true; }
      }
      const interrupted = flow.status === 'running' && Date.now() - new Date(flow.created_at).getTime() > 120_000;
      items.push({ ...flow, context: minimize(flow.context),
        result: stale ? { kind: 'insufficient', answer: 'Nguồn hoặc quyền đã thay đổi. Hãy chạy lại yêu cầu để đọc dữ liệu hiện tại.', source_ids: [] } : flow.result,
        needs_refresh: stale, status: interrupted ? 'failed' : flow.status, error_code: interrupted ? 'NIA_INTERRUPTED' : flow.error_code,
        evidence, steps: executions.map((item) => ({ id: item.id, tool_name: item.tool_name, status: item.status, error_code: item.error_code })) });
    }
    const currentActor = await this.policy.actor(actorId);
    for (const item of items) {
      if (item.evidence.some((source) => source.required_permissions.some((code) => !currentActor.permissions.includes(code)))) {
        item.evidence = item.evidence.filter((source) => source.required_permissions.every((code) => currentActor.permissions.includes(code)));
        item.needs_refresh = true;
        item.result = { kind: 'insufficient', answer: 'Quyền đã thay đổi. Hãy đọc lại nguồn.', source_ids: [] };
      }
    }
    return { conversation, workflows: items, proposals: await this.actions.list(id, actorId) };
  }

  async send(id: string, actorId: string, question: string, requestKey: string, context: Record<string, unknown> = {}) {
    if (typeof question !== 'string' || !question.trim() || question.length > 4000) throw aiError('VALIDATION_ERROR', 'Nội dung phải có 1–4000 ký tự.', 400);
    id = uuid(id);
    requestKey = uuid(requestKey);
    await this.policy.actor(actorId);
    await this.actions.conversation(this.connection.db, id, actorId);
    // Keep the entire accepted DTO, including constraints at the end of a long request.
    const safeQuestion = String(minimize(question.trim(), 0, true, 4000));
    // A page context is only a hint; source ID permissions are resolved by tools.
    if (Object.keys(context).some((key) => !['resource', 'id'].includes(key))) throw aiError('VALIDATION_ERROR', 'Ngữ cảnh không hợp lệ.', 400);
    if (context.id != null) context = { ...context, id: uuid(context.id) };
    if (context.resource != null && !['product', 'variant', 'quote', 'contact', 'customer', 'import', 'file', 'content'].includes(String(context.resource))) throw aiError('VALIDATION_ERROR', 'Nguồn ngữ cảnh không hợp lệ.', 400);
    const workflow = await this.connection.db.transaction(async (trx) => {
      await trx.raw('SELECT pg_advisory_xact_lock(hashtext(?))', [`nia-message:${actorId}`]);
      const replay = await trx<Workflow>('nia_workflow').where({ conversation_id: id, request_key: requestKey }).first();
      if (replay) {
        if (replay.question !== safeQuestion || fingerprint(replay.context) !== fingerprint(context)) throw aiError('NIA_IDEMPOTENCY_CONFLICT', 'Mã yêu cầu đã dùng cho nội dung khác.', 409);
        return { ...replay, replayed: true };
      }
      const running = await trx('nia_workflow as w').join('nia_conversation as c', 'c.id', 'w.conversation_id').where('c.owner_id', actorId).where('w.status', 'running').where('w.created_at', '>', new Date(Date.now() - 120_000)).first('w.id');
      if (running) throw aiError('NIA_BUSY', 'Một công việc NIA đang chạy. Hãy dừng hoặc chờ hoàn tất.', 409);
      const recent = await trx('nia_workflow as w').join('nia_conversation as c', 'c.id', 'w.conversation_id').where('c.owner_id', actorId).where('w.created_at', '>', new Date(Date.now() - 60_000)).count('* as count').first();
      if (Number(recent?.count) >= 60) throw aiError('NIA_RATE_LIMIT', 'Bạn đã dùng hết hạn mức công việc trong một phút.', 429);
      const [row] = await trx('nia_workflow').insert({ id: randomUUID(), conversation_id: id, request_key: requestKey, question: safeQuestion, context }).returning('*');
      return { ...row, replayed: false } as Workflow & { replayed: boolean };
    });
    if (workflow.replayed) return { workflow_id: workflow.id, replayed: true, status: workflow.status };
    const abort = new AbortController();
    this.active.set(workflow.id, { actorId, abort });
    try {
      const history = await this.detail(id, actorId);
      const input: unknown[] = history.workflows.filter((item) => item.id !== workflow.id && item.status === 'completed' && !item.needs_refresh).slice(-4).flatMap((item) => [
        { role: 'user', content: item.question }, { role: 'assistant', content: JSON.stringify(item.result) }
      ]);
      input.push({ role: 'user', content: safeQuestion });
      const evidence: Evidence[] = [];
      if (context.id) {
        const contextTools: Record<string, string> = { product: 'product_detail', variant: 'variant_specs', quote: 'quote_items', contact: 'contact_detail', customer: 'customer_profile', import: 'import_preview', file: 'file_metadata', content: 'content_get_draft' };
        const name = contextTools[String(context.resource)];
        if (!name) throw aiError('VALIDATION_ERROR', 'Ngữ cảnh trang cần loại bản ghi hợp lệ.', 400);
        const source = await this.boundedTool(name, { id: context.id }, actorId, id, abort.signal);
        await this.connection.db('nia_tool_execution').insert({ id: source.evidence_id, workflow_id: workflow.id, tool_name: name, arguments: source.arguments, required_permissions: JSON.stringify(source.required_permissions), fingerprint: source.fingerprint, status: 'completed' });
        evidence.push(source);
        input.push({ type: 'function_call', name, call_id: 'page_context', arguments: JSON.stringify(source.arguments) }, { type: 'function_call_output', call_id: 'page_context', output: JSON.stringify(source) });
      }
      const usage = { input_tokens: 0, output_tokens: 0 };
      let result: AiResponse['result'] = null;
      let calls = 0;
      const deadline = AbortSignal.timeout(60_000);
      const signal = AbortSignal.any([abort.signal, deadline]);
      for (let turn = 0; turn < 6; turn++) {
        signal.throwIfAborted();
        const actor = await this.policy.actor(actorId);
        if (JSON.stringify(input).length > 80_000 || usage.input_tokens + usage.output_tokens > 20_000) throw aiError('NIA_BUDGET_EXCEEDED', 'Công việc vượt hạn mức ngữ cảnh.');
        const catalog = this.tools.catalog(actor).map(({ name, description, parameters }) => ({ name, description, parameters }));
        const response = await this.ai.respond({ input, tools: catalog, signal });
        usage.input_tokens += response.usage.input_tokens;
        usage.output_tokens += response.usage.output_tokens;
        if (response.calls.length) {
          input.push(...(response.continuation ?? response.calls.map((call) => ({ type: 'function_call', call_id: call.call_id, name: call.name, arguments: JSON.stringify(call.arguments) }))));
          for (const call of response.calls) {
            signal.throwIfAborted();
            if (++calls > 12) throw aiError('NIA_TOOL_LIMIT', 'Đã dừng vòng lặp công cụ.');
            const started = randomUUID();
            try {
              const source = await this.boundedTool(call.name, call.arguments, actorId, id, signal);
              await this.connection.db('nia_tool_execution').insert({ id: source.evidence_id, workflow_id: workflow.id, tool_name: call.name,
                arguments: call.arguments, required_permissions: JSON.stringify(source.required_permissions), fingerprint: source.fingerprint, status: 'completed',
                proposal_id: isProposalTool(call.name) ? (source.data as { proposal_id: string }).proposal_id : null });
              evidence.push(source);
              input.push({ type: 'function_call_output', call_id: call.call_id, output: JSON.stringify(source) });
            } catch (error) {
              const code = this.code(error);
              await this.connection.db('nia_tool_execution').insert({ id: started, workflow_id: workflow.id, tool_name: call.name.slice(0, 80), arguments: minimize(call.arguments), required_permissions: '[]', status: 'failed', error_code: code });
              // Permission errors stop the turn, rather than inviting model retries to bypass policy.
              throw error;
            }
          }
          continue;
        }
        if (!response.result) throw aiError('AI_MALFORMED', 'AI chưa trả kết quả hợp lệ.', 502);
        const allowed = new Set(evidence.map((item) => item.evidence_id));
        if (response.result.source_ids.some((sourceId) => !allowed.has(sourceId))) throw aiError('NIA_UNVERIFIED_SOURCE', 'AI tham chiếu nguồn chưa được xác minh.', 502);
        const foundIds = response.result.answer.match(/[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/gi) ?? [];
        const recordIds = collectRecordIds(evidence.map((source) => source.data));
        if (foundIds.some((sourceId) => !allowed.has(sourceId.toLowerCase()) && !recordIds.has(sourceId.toLowerCase()))) throw aiError('NIA_UNVERIFIED_SOURCE', 'AI đề cập ID ngoài bản ghi đã được xác minh.', 502);
        for (const item of evidence) {
          requirePermissions(await this.policy.actor(actorId), item.required_permissions);
          if (!isProposalTool(item.tool_name)) {
            const current = await this.boundedTool(item.tool_name, item.arguments, actorId, id, signal);
            if (current.fingerprint !== item.fingerprint) throw aiError('NIA_STALE_EVIDENCE', 'Dữ liệu nguồn thay đổi trong khi tạo câu trả lời. Hãy chạy lại.', 409);
          }
        }
        result = response.result;
        break;
      }
      signal.throwIfAborted();
      if (!result) throw aiError('NIA_TOOL_LIMIT', 'Đã dừng vòng lặp công cụ.');
      const pending = evidence.some((item) => isProposalTool(item.tool_name));
      await this.connection.db.transaction(async (trx) => {
        await trx('nia_workflow').where({ id: workflow.id, status: 'running' }).update({ status: pending ? 'awaiting_confirmation' : 'completed', result: { ...result, answer: String(minimize(result!.answer, 0, true, 12_000)) }, usage, finished_at: trx.fn.now() });
        if (pending) await this.actions.reconcileWorkflow(trx, workflow.id);
      });
    } catch (error) {
      await this.connection.db('nia_workflow').where({ id: workflow.id, status: 'running' }).update({ status: abort.signal.aborted ? 'cancelled' : 'failed', error_code: abort.signal.aborted ? 'AI_CANCELLED' : this.code(error), finished_at: this.connection.db.fn.now() });
    } finally { this.active.delete(workflow.id); }
    return { workflow_id: workflow.id, status: (await this.connection.db('nia_workflow').where({ id: workflow.id }).first('status')).status, replayed: false };
  }

  async cancel(conversationId: string, actorId: string) {
    await this.policy.actor(actorId);
    await this.actions.conversation(this.connection.db, conversationId, actorId);
    const rows = await this.connection.db('nia_workflow').where({ conversation_id: conversationId, status: 'running' }).select('id');
    for (const row of rows) this.active.get(row.id)?.abort.abort();
    await this.connection.db('nia_workflow').where({ conversation_id: conversationId, status: 'running' }).update({ status: 'cancelled', error_code: 'AI_CANCELLED', finished_at: this.connection.db.fn.now() });
    return { cancelled: rows.length };
  }

  async runTool(id: string, actorId: string, name: string, args: Record<string, unknown>) {
    await this.policy.actor(actorId);
    await this.actions.conversation(this.connection.db, id, actorId);
    if (isProposalTool(name)) throw aiError('NIA_ACTION_INVALID', 'Dùng luồng đề xuất để chuẩn bị thao tác ghi.', 400);
    const source = await this.boundedTool(name, args, actorId);
    return this.connection.db.transaction(async (trx) => {
      const workflowId = randomUUID();
      await trx('nia_workflow').insert({ id: workflowId, conversation_id: id, request_key: randomUUID(),
        question: `Đọc dữ liệu: ${name}`, context: {}, status: 'completed', finished_at: trx.fn.now(),
        result: { kind: 'source', answer: 'Kết quả công cụ nghiệp vụ. Dữ liệu nguồn được backend kiểm tra lại khi mở lịch sử.', source_ids: [source.evidence_id] } });
      await trx('nia_tool_execution').insert({ id: source.evidence_id, workflow_id: workflowId, tool_name: name,
        arguments: args, required_permissions: JSON.stringify(source.required_permissions), fingerprint: source.fingerprint, status: 'completed' });
      return { workflow_id: workflowId };
    });
  }

  async feedback(workflowId: string, actorId: string, rating: string, comment?: string) {
    await this.policy.actor(actorId);
    if (!['helpful', 'incorrect'].includes(rating) || (comment != null && (typeof comment !== 'string' || comment.length > 1000))) throw aiError('VALIDATION_ERROR', 'Phản hồi không hợp lệ.', 400);
    const workflow = await this.connection.db('nia_workflow').where({ id: uuid(workflowId) }).first('conversation_id');
    if (!workflow) throw aiError('NOT_FOUND', 'Không tìm thấy công việc.', 404);
    await this.actions.conversation(this.connection.db, workflow.conversation_id, actorId);
    await this.connection.db('nia_feedback').insert({ id: randomUUID(), workflow_id: workflowId, actor_id: actorId, rating, comment: comment ? minimize(comment) : null }).onConflict(['workflow_id', 'actor_id']).merge(['rating', 'comment']);
    return { saved: true };
  }

  async usage(actorId: string) {
    await this.policy.actor(actorId);
    const [totals] = await this.connection.db('nia_workflow as w').join('nia_conversation as c', 'c.id', 'w.conversation_id').where('c.owner_id', actorId)
      .select(this.connection.db.raw("count(*)::int as requests, coalesce(sum((usage->>'input_tokens')::int),0)::int as input_tokens, coalesce(sum((usage->>'output_tokens')::int),0)::int as output_tokens"));
    return { ...totals, provider: this.ai.health().provider, live_verified: false };
  }

  private code(error: unknown) { return error && typeof error === 'object' && 'code' in error && typeof error.code === 'string' ? error.code.slice(0, 80) : 'NIA_EXECUTION_FAILED'; }

  private async boundedTool(name: string, args: Record<string, unknown>, actorId: string, conversationId?: string, parentSignal?: AbortSignal): Promise<Evidence> {
    const deadline = AbortSignal.timeout(15_000);
    const signal = parentSignal ? AbortSignal.any([deadline, parentSignal]) : deadline;
    signal.throwIfAborted();
    let listener: () => void = () => {};
    const stopped = new Promise<never>((_resolve, reject) => {
      listener = () => reject(aiError(parentSignal?.aborted ? 'AI_CANCELLED' : 'NIA_TOOL_TIMEOUT', 'Công cụ đã dừng hoặc quá thời gian.'));
      signal.addEventListener('abort', listener, { once: true });
    });
    try { return await Promise.race([this.tools.execute(name, args, actorId, conversationId), stopped]); }
    finally { signal.removeEventListener('abort', listener); }
  }
}

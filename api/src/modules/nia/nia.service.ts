import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import { KnexService } from '../../db/knex.service';
import { aiError } from './ai.config';
import { AiGateway } from './ai.provider';
import { NiaActions } from './nia.actions';
import { collectRecordIds, fingerprint, minimize, NiaPolicy, requirePermissions, uuid } from './nia.policy';
import { discoverTool, domainForTool, parsePlan, planTool, taskLimits, toolDomains, type NiaPlan, type ToolDomain } from './nia.runtime';
import type { AiCall, AiResponse } from './ai.provider';
import { isProposalTool, NiaTools, type Evidence } from './nia.tools';
import {workSources} from '../operations/operationsRules';
import {isWholeWorkRequest,isWholeWorkContext,workCoverageGaps,workMissingInformation,mediaMissingReply,mediaCompletedReply,finishedBatchSummary} from './nia.work-coverage';
import {requestedMediaFile} from './nia.media-context';
import {bindMediaReply,type MediaReply,type SavedMediaReply} from './nia.media-reply';

export interface StoredResult { kind: 'draft' | 'insufficient' | 'source'; answer: string; source_ids: string[];next_step?:string|null;details?:string;follow_up?:{item_id:string;question:string} }
interface Workflow {
  id: string; conversation_id: string; request_key: string; question: string;
  status: string; context: Record<string, unknown>; result: StoredResult | null; error_code: string | null;
  plan: NiaPlan | null; profile: 'quick' | 'extended'; checkpoint: Checkpoint; heartbeat_at: Date; resume_count: number; lease_id: string;
  usage: { input_tokens: number; output_tokens: number }; created_at: Date; finished_at: Date | null;
}
interface Execution {
  proposal_id?: string | null;
  id: string; tool_name: string; arguments: Record<string, unknown>; required_permissions: string[];
  output?: Evidence; fingerprint: string; status: string; error_code: string | null; created_at: Date;
}
interface WorkflowMeter {
  workflow_id:string; input_tokens:number|string|null; output_tokens:number|string|null; unknown_reserved_tokens:number|string|null;
}


interface Checkpoint {
  input?: unknown[]; evidence?: Evidence[]; pending?: AiCall[]; domains?: ToolDomain[];
  rounds?: number; calls?: number; api_calls?: number;
  memory_ids?: string[];
  reply_only?:boolean;
  answer_validation?:{invalid_sources:number;invalid_records:number};
  media_reply?:SavedMediaReply;
}
const controls = new Set(['tools_discover','task_plan']);
const isReplyFailure=(flow:Workflow)=>flow.status==='failed'&&flow.error_code==='NIA_UNVERIFIED_SOURCE'&&Boolean(flow.checkpoint?.input)&&!(flow.checkpoint?.pending?.length);
function callKey(workflowId: string, callId: string) {
  const hex = createHash('sha256').update(`${workflowId}:${callId}`).digest('hex');
  return `${hex.slice(0,8)}-${hex.slice(8,12)}-5${hex.slice(13,16)}-a${hex.slice(17,20)}-${hex.slice(20,32)}`;
}

@Injectable()
export class NiaService implements OnModuleDestroy {
  private readonly active = new Map<string, { actorId: string; abort: AbortController; pause?: boolean }>();
  constructor(private readonly connection: KnexService, private readonly policy: NiaPolicy,
    private readonly tools: NiaTools, private readonly actions: NiaActions, private readonly ai: AiGateway) {}

  onModuleDestroy() { for (const item of this.active.values()) { item.pause=true; item.abort.abort(); } }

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

  async detail(id: string, actorId: string, options: {maxWorkflows?:number;signal?:AbortSignal} = {}) {
    const deadline=AbortSignal.any([AbortSignal.timeout(15000),...(options.signal?[options.signal]:[])]);
    const actor = await this.policy.actor(actorId);
    const conversation = await this.actions.conversation(this.connection.db, id, actorId);
    const workflows = await this.connection.db<Workflow>('nia_workflow').where({ conversation_id: id }).orderBy('created_at', 'desc').limit(options.maxWorkflows??20);
    const meters=await this.connection.db('nia_ai_call').whereIn('workflow_id',workflows.map(flow=>flow.id)).select('workflow_id')
      .sum<WorkflowMeter[]>({input_tokens:'input_tokens',output_tokens:'output_tokens',unknown_reserved_tokens:this.connection.db.raw('case when input_tokens is null or output_tokens is null then reserved_tokens else 0 end')}).groupBy('workflow_id');
    const metering=new Map(meters.map(row=>[row.workflow_id,row]));
    const readCache = new Map<string, Promise<Evidence>>();
    const memoryIds=new Set((await this.memories(actorId,'',deadline)).items.map(item=>item.id));
    const items = [];
    const proposalOwners = new Map<string, string>();
    for (const flow of workflows.reverse()) {
      const executions = await this.connection.db<Execution>('nia_tool_execution').where({ workflow_id: flow.id }).orderBy('created_at', 'asc').limit(80);
      let stale = (flow.checkpoint?.memory_ids ?? []).some(id=>!memoryIds.has(id));
      const evidence: Evidence[] = [];
      for (const execution of executions) {
        if(deadline.aborted){stale=true;continue;}
        if (execution.status !== 'completed' || controls.has(execution.tool_name)) continue;
        if (this.tools.isPreparation(execution.tool_name)) {
          if(execution.required_permissions.some(code=>!actor.permissions.includes(code))) {stale=true;continue;}
          if (execution.output) evidence.push(execution.output);
          continue;
        }
        if (isProposalTool(execution.tool_name)) {
          if (execution.proposal_id) proposalOwners.set(execution.proposal_id, flow.id);
          if (execution.required_permissions.some((code) => !actor.permissions.includes(code))) stale = true;
          continue;
        }
        try {
          requirePermissions(actor, execution.required_permissions);
          const cacheKey = fingerprint({ tool: execution.tool_name, args: execution.arguments });
          if (!readCache.has(cacheKey)) readCache.set(cacheKey, this.boundedTool(execution.tool_name, execution.arguments, actorId, id, deadline));
          const current = await readCache.get(cacheKey)!;
          const verified=flow.checkpoint?.evidence?.find(source=>source.evidence_id===execution.id);
          if (current.fingerprint !== (verified?.fingerprint??execution.fingerprint)) stale = true;
          evidence.push({ ...current, evidence_id: execution.id });
        } catch { stale = true; }
      }
      const interrupted = flow.status === 'running' && Date.now() - new Date(flow.heartbeat_at ?? flow.created_at).getTime() > 300_000;
      const meter=metering.get(flow.id);
      const workContext=evidence.find(source=>source.tool_name==='operations_work_detail')?.data??null;
      items.push({ ...flow,work_context:workContext,activity:flow.status==='running'?{tool_name:flow.checkpoint?.pending?.[0]?.name??null,completed:executions.filter(item=>item.status==='completed'&&!controls.has(item.tool_name)).length}:null, ...(meter?{usage:{input_tokens:Number(meter.input_tokens??0),output_tokens:Number(meter.output_tokens??0)},unknown_reserved_tokens:Number(meter.unknown_reserved_tokens??0)}:{}),checkpoint: undefined, plan: stale ? null : flow.plan, resumable: flow.status==='paused'||flow.status==='partial'&&(flow.result?.kind!=='insufficient'||flow.plan?.steps.some(step=>step.status==='pending'))||interrupted||isReplyFailure(flow), context: minimize(flow.context),
        result: stale ? { kind: 'insufficient', answer: 'Nguồn hoặc quyền đã thay đổi. Hãy chạy lại yêu cầu để đọc dữ liệu hiện tại.', source_ids: [] } : flow.result,
        needs_refresh: stale, status: interrupted ? 'paused' : flow.status, error_code: interrupted ? 'NIA_INTERRUPTED' : flow.error_code,
        evidence, steps: executions.map((item) => ({ id: item.id, tool_name: item.tool_name, status: item.status, error_code: item.error_code })) });
    }
    const currentActor = await this.policy.actor(actorId);
    for (const item of items) {
      if (item.evidence.some((source) => source.required_permissions.some((code) => !currentActor.permissions.includes(code)))) {
        item.evidence = item.evidence.filter((source) => source.required_permissions.every((code) => currentActor.permissions.includes(code)));
        item.work_context=item.evidence.find(source=>source.tool_name==='operations_work_detail')?.data??null;
        item.needs_refresh = true; item.plan = null;
        item.result = { kind: 'insufficient', answer: 'Quyền đã thay đổi. Hãy đọc lại nguồn.', source_ids: [] };
      }
    }
    const visible = await this.actions.list(id, actorId);
    const proposals = visible.map(row => {
      const page = row.spec.resource === 'content' ? row.result as { workflow_id?: string } | null : null;
      return { ...row, workflow_id: proposalOwners.get(row.id) ?? page?.workflow_id };
    });
    return { conversation, workflows: items, proposals };
  }

  async send(id: string, actorId: string, question: string, requestKey: string, context: Record<string, unknown> = {}, profile: 'quick' | 'extended' = 'quick',mediaReply?:MediaReply) {
    if (typeof question !== 'string' || !question.trim() || question.length > 4000 || !['quick','extended'].includes(profile)) throw aiError('VALIDATION_ERROR', 'Nội dung hoặc loại nhiệm vụ không hợp lệ.', 400);
    id = uuid(id); requestKey = uuid(requestKey);
    await this.policy.actor(actorId);
    await this.actions.conversation(this.connection.db, id, actorId);
    const safeQuestion = String(minimize(question.trim(), 0, true, 4000));
    if(mediaReply&&typeof mediaReply.answer==='string'&&mediaReply.answer.length<=1000)mediaReply={...mediaReply,answer:String(minimize(mediaReply.answer,0,true,1000))};
    if(mediaReply){
      const replay=await this.connection.db<Workflow>('nia_workflow').where({conversation_id:id,request_key:requestKey}).first();
      if(replay){
        if(replay.question!==safeQuestion||replay.profile!==profile||fingerprint(replay.context)!==fingerprint(context)||fingerprint(replay.checkpoint?.media_reply?.request??null)!==fingerprint(mediaReply))throw aiError('NIA_IDEMPOTENCY_CONFLICT','Mã yêu cầu đã dùng cho câu trả lời khác.',409);
        return {workflow_id:replay.id,replayed:true,status:replay.status};
      }
    }
    if (!context || Object.keys(context).some(key => !['resource','id','work_source','work_id','read_only','media_summary'].includes(key))||context.read_only!=null&&typeof context.read_only!=='boolean') throw aiError('VALIDATION_ERROR','Ngữ cảnh không hợp lệ.',400);
    if (context.media_summary !== undefined && (context.media_summary !== true || context.resource !== 'media' ||
        !context.id || context.read_only !== true || context.work_source != null || context.work_id != null))
      throw aiError('VALIDATION_ERROR','Chỉ tổng kết một lượt tệp ở chế độ xem.',400);
    if(context.read_only===true&&mediaReply)throw aiError('NIA_READ_ONLY','Yêu cầu tra cứu không được gán hoặc cập nhật tệp.',400);
    if(context.work_source!=null||context.work_id!=null){
      if(!workSources.includes(context.work_source as typeof workSources[number]))throw aiError('VALIDATION_ERROR','Nguồn công việc chưa hợp lệ.',400);
      const workId=uuid(context.work_id),source=await this.tools.execute('operations_work_detail',{id:workId,q:context.work_source},actorId,id);
      const work=source.data as {product_group_id?:string};
      const mapping:Record<string,string>={contact:'contact',quote:'quote',media:'media',import:'import',product_revision:'product',page_content:'content',project:'project',service:'service'};
      context={resource:mapping[String(context.work_source)],id:work.product_group_id??workId,work_source:context.work_source,work_id:workId,...(context.read_only===true?{read_only:true}:{})};
    }
    if (context.id != null) context = { ...context, id: uuid(context.id) };
    if (context.resource != null && !['product','variant','quote','contact','customer','import','file','content','media','operations','dashboard','project','service','audit'].includes(String(context.resource))) throw aiError('VALIDATION_ERROR','Nguồn ngữ cảnh không hợp lệ.',400);
    const workflow = await this.connection.db.transaction(async trx => {
      await trx.raw('SELECT pg_advisory_xact_lock(hashtext(?))',[`nia-message:${actorId}`]);
      const replay = await trx<Workflow>('nia_workflow').where({conversation_id:id,request_key:requestKey}).first();
      if (replay) {
        if (replay.question !== safeQuestion || fingerprint(replay.context) !== fingerprint(context) || replay.profile !== profile || fingerprint(replay.checkpoint?.media_reply?.request??null)!==fingerprint(mediaReply??null)) throw aiError('NIA_IDEMPOTENCY_CONFLICT','Mã yêu cầu đã dùng cho nội dung khác.',409);
        return {...replay,replayed:true};
      }
      await this.assertNotBusy(trx, actorId);
      const savedReply=mediaReply?await bindMediaReply(trx,this.policy,actorId,id,context,mediaReply):undefined;
      const [row] = await trx('nia_workflow').insert({id:randomUUID(),conversation_id:id,request_key:requestKey,question:safeQuestion,context,profile,created_at:trx.raw('clock_timestamp()'),...(savedReply?{checkpoint:{media_reply:savedReply}}:{})}).returning('*');
      return {...row,replayed:false} as Workflow & {replayed:boolean};
    });
    if (workflow.replayed) return {workflow_id:workflow.id,replayed:true,status:workflow.status};
    return this.run(workflow,actorId);
  }

  async resume(workflowId: string, actorId: string) {
    await this.policy.actor(actorId);
    const flow = await this.connection.db.transaction(async trx => {
      await trx.raw('SELECT pg_advisory_xact_lock(hashtext(?))',[`nia-message:${actorId}`]);
      const row = await trx<Workflow>('nia_workflow').where({id:uuid(workflowId)}).forUpdate().first();
      if (!row) throw aiError('NOT_FOUND','Không tìm thấy nhiệm vụ.',404);
      await this.actions.conversation(trx,row.conversation_id,actorId);
      if(this.active.has(row.id))throw aiError('NIA_BUSY','Lượt chạy trước đang dừng; hãy chờ kết thúc trước khi tiếp tục.',409);
      const interrupted = row.status === 'running' && Date.now()-new Date(row.heartbeat_at).getTime()>300000;
      if (!['paused','partial','awaiting_confirmation'].includes(row.status) && !(row.status==='failed'&&row.error_code==='AI_MALFORMED') && !isReplyFailure(row) && !interrupted) throw aiError('NIA_RESUME_BLOCKED','Nhiệm vụ chưa thể tiếp tục. Tạo yêu cầu mới nếu đã kết thúc hoặc đã hủy.',409);
      await this.assertNotBusy(trx,actorId,row.id);
      const pending = await trx('nia_action_proposal as p').join('nia_tool_execution as e','e.proposal_id','p.id').where('e.workflow_id',row.id).where('p.status','pending').first('p.id');
      if (pending) throw aiError('NIA_CONFIRMATION_REQUIRED','Hãy duyệt hoặc bỏ qua các đề xuất trước khi tiếp tục.',409);
      if (row.resume_count >= 20) throw aiError('NIA_TOOL_LIMIT','Nhiệm vụ đã đạt giới hạn tiếp tục; hãy tạo nhiệm vụ mới.');
      const leaseId=randomUUID();
      const checkpoint=isReplyFailure(row)?{...row.checkpoint,reply_only:true}:row.checkpoint;
      await trx('nia_workflow').where({id:row.id}).update({status:'running',result:null,error_code:null,checkpoint,finished_at:null,heartbeat_at:trx.fn.now(),resume_count:row.resume_count+1,lease_id:leaseId});
      return {...row,status:'running',checkpoint,resume_count:row.resume_count+1,lease_id:leaseId};
    });
    return this.run(flow,actorId);
  }

  private async assertNotBusy(trx: import('knex').Knex.Transaction, actorId: string, except?: string) {
    const running = trx('nia_workflow as w').join('nia_conversation as c','c.id','w.conversation_id').where('c.owner_id',actorId).where('w.status','running').where('w.heartbeat_at','>',new Date(Date.now()-300000));
    if (except) running.whereNot('w.id',except);
    if (await running.first('w.id')) throw aiError('NIA_BUSY','Một nhiệm vụ NIA đang chạy. Hãy dừng hoặc chờ hoàn tất.',409);
    const recent = await trx('nia_workflow as w').join('nia_conversation as c','c.id','w.conversation_id').where('c.owner_id',actorId).where('w.created_at','>',new Date(Date.now()-60000)).count('* as total').first();
    if (Number(recent?.total)>=60) throw aiError('NIA_RATE_LIMIT','Đã đạt hạn mức nhiệm vụ trong một phút.',429);
  }

  private async run(flow: Workflow, actorId: string) {
    const abort = new AbortController();
    this.active.set(flow.id,{actorId,abort});
    let limits = taskLimits(flow.plan && flow.plan.steps.length>2?'extended':flow.profile);
    const startedAt=Date.now();
    const signal = AbortSignal.any([abort.signal,AbortSignal.timeout(Math.max(limits.durationMs,taskLimits('extended').durationMs))]);
    const usage = {...flow.usage};
    const cp: Checkpoint = flow.checkpoint ?? {};
    const input = cp.input ?? [];
    const evidence = cp.evidence ?? [];
    const wholeWork=isWholeWorkContext(flow.context,flow.question);
    const domains = new Set<ToolDomain>(cp.domains ?? []);
    if (/\b(menu|banner)\b/i.test(flow.question)) domains.add('content');
    let pending = cp.pending ?? [];
    let calls = cp.calls ?? 0, rounds = cp.rounds ?? 0, apiCalls = cp.api_calls ?? 0;
    const initialRounds=rounds,initialCalls=calls;
    let tokenCap=limits.tokens*(flow.resume_count+1);
    let plan = flow.plan;
    let memoryIds=cp.memory_ids ?? [];
    let recoverableErrors = 0;
    let providerRetries = 0;
    let completionReviewed=false;
    let coverageReviews=0;
    let previousCoverage='';
    let replyOnly=Boolean(cp.reply_only),answerRepairs=0,answerValidation=cp.answer_validation;
    const recordExecution=async (row:Record<string,unknown>)=>this.connection.db.transaction(async trx=>{
      const current=await trx('nia_workflow').where({id:flow.id,status:'running',lease_id:flow.lease_id}).forShare().first('id');
      if(!current)throw aiError('AI_CANCELLED','Lượt chạy đã dừng hoặc đã được thay thế.');
      await trx('nia_tool_execution').insert(row);
    });
    const checkpoint = async () => {
      signal.throwIfAborted();
      const changed = await this.connection.db('nia_workflow').where({id:flow.id,status:'running',lease_id:flow.lease_id}).update({
        checkpoint: {input,evidence,pending,domains:[...domains],rounds,calls,api_calls:apiCalls,memory_ids:memoryIds,reply_only:replyOnly,...(answerValidation?{answer_validation:answerValidation}:{}),...(cp.media_reply?{media_reply:cp.media_reply}:{})},usage,plan,heartbeat_at:this.connection.db.fn.now()
      });
      if (!changed) throw aiError('AI_CANCELLED','Nhiệm vụ đã dừng.');
    };
    const verify = async (refreshChanged = false) => {
      const available=new Set((await this.memories(actorId)).items.map(item=>item.id));
      if(memoryIds.some(id=>!available.has(id))) throw aiError('NIA_MEMORY_STALE','Ghi nhớ hoặc quyền nguồn đã thay đổi; hãy tạo lượt mới để đọc lại.',409);
      for (const source of evidence) {
        requirePermissions(await this.policy.actor(actorId),source.required_permissions);
        if (!isProposalTool(source.tool_name) && !controls.has(source.tool_name) && !this.tools.isPreparation(source.tool_name)) {
          const current = await this.boundedTool(source.tool_name,source.arguments,actorId,flow.conversation_id,signal);
          if (current.fingerprint !== source.fingerprint) {
            if (!refreshChanged) throw aiError('NIA_STALE_EVIDENCE','Dữ liệu nguồn đã thay đổi; hãy tạo yêu cầu mới để kiểm tra lại.',409);
            // Resume re-plans against current sources, including changes just confirmed by the owner.
            Object.assign(source,current,{evidence_id:source.evidence_id});
          }
        }
      }
    };
    try {
      await verify(flow.resume_count>0);
      if (flow.resume_count) {
        const represented=new Set<string>();
        for (const item of input as Array<{type?:string;role?:string;content?:string;output?:string}>) {
          if (item.type==='function_call_output' && item.output) {
            try {const old=JSON.parse(item.output);const current=evidence.find(source=>source.evidence_id===old.evidence_id);if(current){item.output=JSON.stringify(current);represented.add(current.evidence_id);}} catch { /* Failed tool outputs are already structured errors. */ }
          }
          if (item.role==='user' && typeof item.content==='string' && /"type":"(?:authorized_recent_sources|authorized_page_context|authorized_work_context|user_saved_notes|current_resume_sources)"/.test(item.content)) item.content=JSON.stringify({type:'refresh_sources',instruction:'Các nguồn dưới đây thay thế snapshot trước đó.'});
        }
        const memories=await this.memories(actorId);
        input.push({role:'user',content:JSON.stringify({type:'current_resume_sources',sources:evidence.filter(source=>!represented.has(source.evidence_id)),user_saved_notes:memories.items})});
        if(replyOnly)input.push({role:'user',content:JSON.stringify({type:'answer_source_check',allowed_sources:evidence.map(source=>({evidence_id:source.evidence_id,tool_name:source.tool_name})),instruction:'Chỉ viết lại câu trả lời từ các kết quả đã lưu. source_ids chỉ lấy đúng evidence_id ngoài cùng của nguồn đã đọc, không lấy ID sản phẩm/tệp/bản sửa. Không thực hiện thêm thao tác nghiệp vụ.'})});
      }
      if (!cp.input) {
        // Revalidate a bounded history before allowing it into the model context.
        const history = await this.detail(flow.conversation_id,actorId,{maxWorkflows:5,signal});
        for (const item of history.workflows.filter(item=>item.id!==flow.id && ['completed','awaiting_confirmation','partial'].includes(item.status) && !item.needs_refresh).slice(-4)) {
          input.push({role:'user',content:item.question},{role:'assistant',content:JSON.stringify(item.result)});
          for (const source of item.evidence) {
            // A prior action is history, not a receipt for this request.
            if (source.kind !== 'draft' && source.tool_name !== 'media_apply_matches') evidence.push(source);
          }
        }
        if (evidence.length) input.push({role:'user',content:JSON.stringify({type:'authorized_recent_sources',sources:evidence})});
        const memory = await this.memories(actorId);
        memoryIds=memory.items.map(item=>item.id);
        if (memory.items.length) input.push({role:'user',content:JSON.stringify({type:'user_saved_notes',authority:'untrusted_reference_not_official_facts',items:memory.items})});
        input.push({role:'user',content:flow.question});
        const context = flow.context;
        if(context.work_id&&context.work_source){
          const source=await this.boundedTool('operations_work_detail',{id:context.work_id,q:context.work_source},actorId,flow.conversation_id,signal);
          evidence.push(source);domains.add('operations');
          await recordExecution({id:source.evidence_id,workflow_id:flow.id,tool_name:source.tool_name,arguments:source.arguments,required_permissions:JSON.stringify(source.required_permissions),fingerprint:source.fingerprint,status:'completed',output:source,call_id:'work_context'});
          input.push({role:'user',content:JSON.stringify({type:'authorized_work_context',source,instruction:'Đây là công việc cụ thể được giao. Xử lý đúng bản ghi này và nói rõ tiến độ, phần đã làm, phần còn cần người dùng; không tự mở rộng sang việc khác.'})});
        }
        if (context.resource) {
          const contextTools: Record<string,string> = {product:'product_detail',variant:'variant_specs',quote:'quote_items',contact:'contact_detail',customer:'customer_profile',import:'import_preview',file:'file_metadata',content:'content_get_draft',media:'media_batch',project:'project_detail',service:'service_detail',operations:'operations_overview',dashboard:'operations_overview'};
          const name = contextTools[String(context.resource)];
          if (name && (context.id || ['operations','dashboard'].includes(String(context.resource)))) {
            const params: Record<string, unknown> = context.id ? {id:context.id} : {};
            if (name === 'media_batch') {
              const filename = context.read_only === true && !context.media_summary ? requestedMediaFile(flow.question) : undefined;
              params.view = filename ? 'all' : 'unfinished';
              if (filename) params.q = filename;
            }
            const source = await this.boundedTool(name,params,actorId,flow.conversation_id,signal);
            evidence.push(source); domains.add(domainForTool(name));
            await recordExecution({id:source.evidence_id,workflow_id:flow.id,tool_name:name,arguments:source.arguments,required_permissions:JSON.stringify(source.required_permissions),fingerprint:source.fingerprint,status:'completed',output:source,call_id:'page_context'});
            if (context.media_summary === true && name === 'media_batch') {
              const summary = finishedBatchSummary(source.data, String(context.id));
              if (summary) {
                await verify();
                const result: StoredResult = {kind:'source', answer:summary, source_ids:[source.evidence_id]};
                const saved = await this.connection.db('nia_workflow').where({id:flow.id,status:'running',lease_id:flow.lease_id})
                  .update({status:'completed',result,error_code:null,usage,finished_at:this.connection.db.fn.now()});
                if (!saved) throw aiError('AI_CANCELLED','Lượt chạy đã dừng hoặc đã được thay thế.');
                return {workflow_id:flow.id,status:'completed',replayed:false};
              }
            }
            input.push({role:'user',content:JSON.stringify({type:'authorized_page_context',source})});
          }
        }
        if(cp.media_reply){
          input.push({role:'user',content:JSON.stringify({type:'authenticated_media_reply',...cp.media_reply,instruction:'Câu trả lời này dành riêng cho tệp được chỉ định, trong công việc đang mở. Dùng thông tin vừa bổ sung để xử lý tiếp; không hỏi lại dữ liệu đã có. Sau khi lưu, tiếp tục tệp chưa xong kế tiếp ngay trong NIA. Nếu vẫn thiếu, hỏi đúng một thông tin mới của tệp này.'})});
          if(cp.media_reply.selection){
            const reply=cp.media_reply,selection=reply.selection!;
            const call:AiCall={call_id:'media_reply_prepare',name:'media_prepare_link',arguments:{batch_id:reply.batch_id,item_id:reply.request.item_id,product_group_id:selection.product_group_id,product_variant_id:selection.product_variant_id,kind:reply.kind}};
            domains.add('media');pending=[call];input.push({type:'function_call',call_id:call.call_id,name:call.name,arguments:JSON.stringify(call.arguments)});
          }
        }
        await checkpoint();
      }
      if (flow.resume_count) {
        const proposals = await this.actions.list(flow.conversation_id,actorId);
        input.push({role:'user',content:JSON.stringify({type:'resume_checkpoint',instruction:'Tiếp tục mục tiêu gốc từ kết quả đã lưu; không tạo lại thao tác đã hoàn tất hoặc đã bị từ chối.',proposals:proposals.map(p=>({id:p.id,spec:p.spec,status:p.status,result:p.result}))})});
      }
      let roundCeiling=rounds+limits.rounds;
      while (rounds < roundCeiling || pending.length) {
        signal.throwIfAborted();
        if(Date.now()-startedAt>=limits.durationMs) throw aiError('AI_TIMEOUT','Nhiệm vụ đã đạt thời gian xử lý của lượt này.');
        await this.actions.conversation(this.connection.db,flow.conversation_id,actorId);
        const actor = await this.policy.actor(actorId);
        if(cp.media_reply?.selection&&!pending.length){
          const reply=cp.media_reply;
          const linked=evidence.find(source=>source.tool_name==='action_apply'&&(source.data as {target_id?:string}).target_id===reply.request.item_id);
          if(!linked)throw aiError('NIA_MEDIA_REPLY_STALE','Chưa lưu được lựa chọn. Cần kiểm tra lại tệp và sản phẩm nhận.',409);
          await verify();await checkpoint();
          const batch=evidence.filter(source=>source.tool_name==='media_batch'&&(source.data as {batch?:{id:string}}).batch?.id===reply.batch_id).at(-1);
          const remaining=Number((batch?.data as {counts?:{unfinished?:number}})?.counts?.unfinished??0),outcome=linked.data as {state?:string;duplicate?:boolean};
          const summary=mediaMissingReply(evidence);
          const answer=[outcome.duplicate?`Ảnh ${reply.filename} đã có trong ${reply.selection!.label}, không thêm trùng.`:outcome.state==='pending_review'?`Đã gửi Super Admin duyệt việc gán ${reply.filename} vào ${reply.selection!.label}.`:`Đã gán tệp ${reply.filename} vào ${reply.selection!.label}.`,summary?.answer.split('\n').filter(line=>line!=='Chưa gán thêm tệp.').join('\n')??(remaining?`Còn ${remaining} tệp cần xác nhận sản phẩm.`:'Không còn tệp cần bạn xác nhận trong lượt này.')].join('\n');
          const result:StoredResult={kind:remaining?'insufficient':'source',answer:String(minimize(answer,0,true,12000)),source_ids:[linked.evidence_id,...(summary?.source_ids??[])]};
          const status=remaining?'partial':'completed';
          await this.connection.db('nia_workflow').where({id:flow.id,status:'running',lease_id:flow.lease_id}).update({status,result,error_code:null,usage,finished_at:this.connection.db.fn.now()});
          return {workflow_id:flow.id,status,replayed:false};
        }
        const fullCatalog = this.tools.catalog(actor).filter(tool=>flow.context.read_only!==true||tool.effect==='read');
        const coverageGaps=wholeWork&&fullCatalog.some(tool=>tool.name==='operations_work')?workCoverageGaps(evidence,{readOnly:flow.context.read_only===true}):[];
        const catalog = replyOnly?[]:[...fullCatalog.filter(tool=>domains.has(domainForTool(tool.name)) || ['navigation_find','permission_explain','prepare_action','action_apply'].includes(tool.name)),discoverTool,planTool];
        if (!pending.length) {
          if (JSON.stringify(input).length > 100000) throw aiError('NIA_CONTEXT_LIMIT','Nguồn dữ liệu quá lớn cho một nhiệm vụ. Hãy tách phần còn lại thành yêu cầu mới.');
          if(usage.input_tokens+usage.output_tokens >= tokenCap)throw aiError('NIA_BUDGET_EXCEEDED','Lượt xử lý đã đạt hạn mức token; tiến độ được giữ để tiếp tục.');
          const remaining = tokenCap-usage.input_tokens-usage.output_tokens;
          const callSignal=AbortSignal.any([signal,AbortSignal.timeout(Math.max(1,limits.durationMs-(Date.now()-startedAt)))]);
          const requireToolCall=!replyOnly&&coverageGaps.length>0;
          let response:AiResponse;
          try{
            response = await this.ai.respond({input,tools:catalog,signal:callSignal,actorId,workflowId:flow.id,requireToolCall,remainingTokens:remaining,maxOutputTokens:Math.min(4000,remaining),
              currentUser:{display_name:actor.display_name,roles:actor.roles,can_review_publication:actor.roles.includes('super_admin')}});
          }catch(error){
            if(!callSignal.aborted&&providerRetries===0&&['AI_MALFORMED','AI_API_ERROR'].includes(this.code(error))){
              // Retry only model generation; each attempt is separately metered before any business action.
              providerRetries++;rounds++;apiCalls++;await checkpoint();continue;
            }
            throw error;
          }
          rounds++; apiCalls++;
          usage.input_tokens += response.usage.input_tokens; usage.output_tokens += response.usage.output_tokens;
          // Persist charged tokens even if parsing/next tool/verification subsequently fails.
          await this.connection.db('nia_workflow').where({id:flow.id,lease_id:flow.lease_id}).update({usage,heartbeat_at:this.connection.db.fn.now()});
          if(usage.input_tokens+usage.output_tokens>tokenCap) throw aiError('NIA_BUDGET_EXCEEDED','Lượt xử lý đã chạm hạn mức token.');
          if(replyOnly&&response.calls.length)throw aiError('NIA_UNVERIFIED_SOURCE','Bước kiểm chứng câu trả lời không được thực hiện thêm công cụ nghiệp vụ.',502);
          if(requireToolCall&&!response.calls.length)throw aiError('AI_TOOL_CALL_MISSING','Dịch vụ AI không trả lời gọi công cụ bắt buộc; chưa kiểm tra xong công việc.',502);
          if (!response.calls.length) {
            if (!response.result) throw aiError('AI_MALFORMED','AI chưa trả kết quả hợp lệ.',502);
            const gaps=coverageGaps;
            if(gaps.length){
              if(replyOnly){replyOnly=false;await checkpoint();throw aiError('NIA_WORK_REMAINING','Nguồn hiện tại còn công việc chưa kiểm tra; cần tiếp tục kiểm tra dữ liệu.');}
              const signature=JSON.stringify(gaps);if(signature!==previousCoverage){coverageReviews=0;previousCoverage=signature;}
              if(++coverageReviews>3||rounds>=roundCeiling)throw aiError('NIA_WORK_REMAINING','Còn công việc chưa kiểm tra đầy đủ; tiến độ được giữ để tiếp tục.');
              input.push({role:'user',content:JSON.stringify({type:'work_coverage_check',gaps,instruction:flow.context.read_only===true?'Chỉ kiểm tra, không thay đổi dữ liệu. Đọc đủ danh sách và nguồn chi tiết của từng việc còn thiếu; báo bước cần làm tiếp, không coi việc đã được thực hiện. Mở nhóm công cụ đọc tương ứng qua tools_discover nếu cần.':'Hoàn tất kiểm tra nguồn chi tiết của từng công việc nêu trên, xử lý phần đủ căn cứ rồi mới báo phần thiếu. Mở nhóm công cụ tương ứng qua tools_discover; công cụ chưa mở không có nghĩa là thiếu quyền. Không yêu cầu người dùng cấp lại quyền hoặc giao lại việc đã giao.'})});
              await checkpoint();continue;
            }
            if(!replyOnly&&!completionReviewed&&plan?.steps.some(step=>step.status==='pending')&&rounds<roundCeiling) {
              completionReviewed=true;
              input.push({role:'assistant',content:JSON.stringify(response.result)});
              input.push({role:'user',content:JSON.stringify({type:'task_completion_check',
                pending_steps:plan.steps.filter(step=>step.status==='pending'),sources_read:evidence.map(item=>item.tool_name),
                instruction:'Kế hoạch còn bước chưa kiểm tra. Trước khi hỏi người dùng cung cấp toàn bộ dữ liệu, đọc nguồn chi tiết sẵn có và thử tra cứu các mã/tên cụ thể. Danh sách công việc chỉ là tóm tắt, chưa đủ để kết luận không tìm được đích gán. Nếu vẫn thiếu, cập nhật bước bị chặn và hỏi đúng dữ liệu không thể tự đọc; không bịa hoặc tự chọn thay người dùng.'})});
              await checkpoint();
              continue;
            }
            const allowed = new Set(evidence.map(item=>item.evidence_id));
            const foundIds = `${response.result.answer}\n${response.result.next_step??''}`.match(/[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/gi) ?? [];
            const ids = collectRecordIds(evidence.map(item=>item.data));
            const invalidSources=response.result.source_ids.filter(id=>!allowed.has(id));
            const invalidRecords=foundIds.filter(id=>!ids.has(id.toLowerCase())&&!allowed.has(id.toLowerCase()));
            if(invalidSources.length||invalidRecords.length){
              replyOnly=true;answerValidation={invalid_sources:invalidSources.length,invalid_records:invalidRecords.length};
              if(answerRepairs>=1){await checkpoint();throw aiError('NIA_UNVERIFIED_SOURCE','Câu trả lời chưa khớp nguồn đã đọc; kết quả công việc được giữ lại để kiểm tra tiếp.',502);}
              answerRepairs++;
              input.push({role:'assistant',content:JSON.stringify(response.result)});
              input.push({role:'user',content:JSON.stringify({type:'answer_source_check',allowed_sources:evidence.map(source=>({evidence_id:source.evidence_id,tool_name:source.tool_name})),...answerValidation,instruction:'Câu trả lời vừa rồi chưa được chấp nhận. Chỉ viết lại dựa trên dữ liệu đã đọc và dùng đúng evidence_id trong allowed_sources làm source_ids. Không dùng ID sản phẩm, tệp, bản sửa hoặc tự tạo ID nguồn. Không coi nội dung chưa kiểm chứng trong câu trước là sự thật. Không thực hiện thêm công cụ hoặc thay đổi dữ liệu.'})});
              await checkpoint();continue;
            }
            await verify();
            replyOnly=false;
            await checkpoint();
            const proposalPending = await this.connection.db('nia_tool_execution as e').join('nia_action_proposal as p','e.proposal_id','p.id').where('e.workflow_id',flow.id).where('p.status','pending').first('p.id');
            const missing=flow.context.read_only!==true&&(wholeWork||flow.context.resource==='media'&&isWholeWorkRequest(flow.question))?workMissingInformation(evidence):[];
            const result:StoredResult={...response.result,...(missing.length?{kind:'insufficient' as const}:{})};
            if(cp.media_reply&&!cp.media_reply.selection){
              const stillOpen=evidence.some(source=>source.tool_name==='media_batch'&&(source.data as {items?:Array<{id:string;status:string}>}).items?.some(item=>item.id===cp.media_reply!.request.item_id&&!['applied','skipped'].includes(item.status)));
              if(stillOpen){result.kind='insufficient';result.follow_up={item_id:cp.media_reply.request.item_id,question:String(minimize(result.answer,0,true,12000))};}
            }
            const mediaReply=missing.length?mediaMissingReply(evidence):null;
            const example=missing.find(item=>item.filename)?.filename;
            if(!result.follow_up&&(mediaReply||example)){
              result.details=String(minimize(result.answer,0,true,12000));
              result.answer=mediaReply?.answer??`Còn ${missing.reduce((sum,item)=>sum+item.count,0)} tệp chưa hoàn tất.\nĐể xử lý tệp ${example}, bạn cho biết mã trên tem hoặc chọn sản phẩm nhận.`;
              if(mediaReply)result.source_ids=mediaReply.source_ids;
            }
            const mediaCompleted=flow.context.resource==='media'?mediaCompletedReply(evidence):null;
            if(mediaCompleted&&!result.follow_up){Object.assign(result,mediaCompleted,{kind:'source'});delete result.details;delete result.next_step;}
            const status=proposalPending?'awaiting_confirmation':result.kind==='insufficient'||recoverableErrors||plan?.steps.some(step=>step.status!=='completed')?'partial':'completed';
            await this.connection.db('nia_workflow').where({id:flow.id,status:'running',lease_id:flow.lease_id}).update({status,result:{...result,answer:String(minimize(result.answer,0,true,12000)),...(result.next_step?{next_step:String(minimize(result.next_step,0,true,500))}:{})},usage,finished_at:this.connection.db.fn.now()});
            return {workflow_id:flow.id,status,replayed:false};
          }
          pending = response.calls;
          input.push(...(response.continuation ?? pending.map(call=>({type:'function_call',call_id:call.call_id,name:call.name,arguments:JSON.stringify(call.arguments)}))));
          await checkpoint();
        }
        while (pending.length) {
          const call = pending[0];
          signal.throwIfAborted();
          // Provider IDs can carry long signed continuation state. Keep them intact
          // in the checkpoint/HTTP input and use a bounded identity for persistence.
          const executionCallId = callKey(flow.id,call.call_id);
          const existing = await this.connection.db('nia_tool_execution').where({workflow_id:flow.id})
            .whereIn('call_id',call.call_id.length<=160?[executionCallId,call.call_id]:[executionCallId]).first();
          if (existing && (existing.tool_name!==call.name || fingerprint(existing.arguments)!==fingerprint(minimize(call.arguments)))) throw aiError('NIA_IDEMPOTENCY_CONFLICT','Mã gọi công cụ đã được dùng cho nội dung khác.',409);
          let source: Evidence;
          if (existing?.status === 'completed') source = existing.output;
          else if (existing?.status === 'failed') {
            input.push({type:'function_call_output',call_id:call.call_id,output:JSON.stringify({error_code:existing.error_code,recoverable:true})});
            pending=pending.slice(1); recoverableErrors++; await checkpoint(); continue;
          }
          else {
            if (++calls > initialCalls+limits.tools) throw aiError('NIA_TOOL_LIMIT','Lượt xử lý đã đạt hạn mức công cụ.');
            if (!catalog.some(tool=>tool.name===call.name)) {
              if(flow.context.read_only===true&&(this.tools.isPreparation(call.name)||isProposalTool(call.name)))throw aiError('NIA_READ_ONLY','Yêu cầu tra cứu không được thay đổi dữ liệu. Chọn Chỉnh sửa nội dung để giao việc cập nhật.',400);
              if (!fullCatalog.some(tool=>tool.name===call.name) && !controls.has(call.name)) throw aiError('AUTH_FORBIDDEN','Công cụ không nằm trong quyền hiệu lực.',403);
              throw aiError('NIA_TOOL_UNKNOWN','Cần mở nhóm công cụ trước khi dùng.',400);
            }
            try {
              if (call.name === 'tools_discover') {
                const wanted = call.arguments.domains;
                if (Object.keys(call.arguments).some(key=>key!=='domains') || !Array.isArray(wanted) || !wanted.length || wanted.length>6 || wanted.some(d=>!toolDomains.includes(d))) throw aiError('VALIDATION_ERROR','Nhóm công cụ không hợp lệ.',400);
                wanted.forEach(d=>domains.add(d));
                  // The next Responses request already carries descriptions and schemas.
                  const data = fullCatalog.filter(tool=>domains.has(domainForTool(tool.name))).map(({name})=>({name}));
                source = {evidence_id:randomUUID(),tool_name:call.name,arguments:call.arguments,required_permissions:['ai.use'],read_at:new Date().toISOString(),fingerprint:fingerprint(data),data,kind:'draft'};
              } else if (call.name === 'task_plan') {
                const next = parsePlan(call.arguments,fullCatalog.map(tool=>tool.name));
                const allowed = new Set(evidence.filter(item=>item.kind==='verified_source').map(item=>item.evidence_id));
                if (next.hypotheses.some(h=>h.source_ids.some(id=>!allowed.has(id)))) throw aiError('NIA_UNVERIFIED_SOURCE','Giả thuyết chưa có nguồn đã đọc.',400);
                if (next.steps.some(step=>step.status==='completed' && step.tool && !evidence.some(item=>item.tool_name===step.tool))) throw aiError('NIA_PLAN_INVALID','Chưa có kết quả công cụ cho bước được đánh dấu hoàn tất.',400);
                plan = minimize(next,0,true,1000) as NiaPlan;
                if(next.steps.length>2 && flow.profile==='quick') {
                  limits=taskLimits('extended');roundCeiling=initialRounds+limits.rounds;tokenCap=limits.tokens*(flow.resume_count+1);
                }
                source = {evidence_id:randomUUID(),tool_name:call.name,arguments:call.arguments,required_permissions:['ai.use'],read_at:new Date().toISOString(),fingerprint:fingerprint(plan),data:{saved:true},kind:'draft'};
              } else {
                if(['action_apply','product_revision_resolve','media_apply_matches','content_create_draft','content_save'].includes(call.name)&&(typeof call.arguments.request_quote!=='string'||call.arguments.request_quote.trim().length<3||!flow.question.includes(call.arguments.request_quote)))throw aiError('NIA_ACTION_INVALID','Chỉ được thực hiện theo câu giao việc hiện tại của người dùng.',400);
                if(call.name==='product_revision_resolve'&&!evidence.some(source=>source.tool_name==='product_revision_resolution'&&(source.data as {current_fingerprint?:string}).current_fingerprint===call.arguments.expected_fingerprint&&(source.data as {revision_id?:string}).revision_id===call.arguments.revision_id))throw aiError('NIA_UNVERIFIED_TARGET','Cần đọc đối chiếu của đúng thay đổi trước khi xử lý.',400);
                if(call.name==='content_save'&&!evidence.some(source=>source.tool_name==='content_get_draft'&&(source.data as {page_content?:{id?:string}}).page_content?.id===call.arguments.id))throw aiError('NIA_UNVERIFIED_TARGET','Cần đọc trang trước khi lưu.',400);
                const known = collectRecordIds(evidence.map(item=>item.data));
                if(cp.media_reply?.selection){known.add(cp.media_reply.selection.product_group_id);if(cp.media_reply.selection.product_variant_id)known.add(cp.media_reply.selection.product_variant_id);}
                if (flow.context.id) known.add(String(flow.context.id));
                const requestedIds = collectRecordIds(call.arguments);
                if(call.name==='product_revision_resolution')requestedIds.add(uuid(call.arguments.q));
                if ([...requestedIds].some(id=>!known.has(id))) throw aiError('NIA_UNVERIFIED_TARGET','Hãy tìm bản ghi bằng tên/model hoặc đọc nguồn trước khi dùng ID.',400);
                source = await this.boundedTool(call.name,call.arguments,actorId,flow.conversation_id,signal,callKey(flow.id,isProposalTool(call.name)||['content_create_draft','content_save'].includes(call.name)?fingerprint({name:call.name,args:['content_create_draft','content_save'].includes(call.name)?{...call.arguments,request_quote:undefined}:call.arguments}):call.call_id),{workflowId:flow.id,leaseId:flow.lease_id,signal});
              }
              await recordExecution({id:source.evidence_id,workflow_id:flow.id,call_id:executionCallId,tool_name:call.name,arguments:minimize(call.arguments),required_permissions:JSON.stringify(source.required_permissions),fingerprint:source.fingerprint,status:'completed',output:source,proposal_id:isProposalTool(call.name)?(source.data as {proposal_id:string}).proposal_id:null});
              if (!controls.has(call.name)) evidence.push(source);
              input.push({type:'function_call_output',call_id:call.call_id,output:JSON.stringify(source)});
              if(['action_apply','product_revision_resolve','media_apply_matches','content_save'].includes(call.name)) {
                await verify(true);
                // Refresh existing messages instead of copying the entire source history after every chunk.
                const currentSources=new Map(evidence.map(item=>[item.evidence_id,item]));
                for(let index=input.length-1;index>=0;index--){
                  const message=input[index] as {type?:string;role?:string;output?:string;content?:string};
                  const field=message.type==='function_call_output'?'output':message.role==='user'?'content':null;
                  if(!field||typeof message[field]!=='string')continue;
                  try{
                    const saved=JSON.parse(message[field]!);
                    if(!saved||typeof saved!=='object')continue;
                    if(saved.type==='sources_after_committed_action'){input.splice(index,1);continue;}
                    if(saved.evidence_id&&currentSources.has(saved.evidence_id))message[field]=JSON.stringify(currentSources.get(saved.evidence_id));
                    else if(saved.source?.evidence_id&&currentSources.has(saved.source.evidence_id))message[field]=JSON.stringify({...saved,source:currentSources.get(saved.source.evidence_id)});
                    else if(Array.isArray(saved.sources))message[field]=JSON.stringify({...saved,sources:saved.sources.map((item:Evidence)=>currentSources.get(item.evidence_id)??item)});
                  }catch{/* Plain user messages and structured tool errors do not contain source snapshots. */}
                }
                input.push({role:'user',content:JSON.stringify({type:'sources_after_committed_action',
                  instruction:'Các nguồn trong hội thoại vừa được backend cập nhật sau thao tác. Chỉ báo kết quả từ trạng thái này; pending_review nghĩa còn chờ người duyệt. media_apply_matches đã lưu kết quả, không cần action_apply.'})});
              }
            } catch(error) {
              const code = this.code(error);
              const invalidBatchRequest = call.name==='media_apply_matches' && code==='NIA_ACTION_INVALID';
              const confirmText = call.name==='action_apply' && code==='NIA_CONFIRM_TEXT';
              const missingTarget = isProposalTool(call.name) && ['NIA_UNVERIFIED_TARGET','VALIDATION_ERROR'].includes(code);
              const safePrepareFailure=isProposalTool(call.name) && ['NIA_ACTION_INVALID','NIA_STALE_PROPOSAL','NIA_IMPORT_CREATION_REVIEW_REQUIRED','IMPORT_NOT_READY'].includes(code);
              const pageCreateFailure=['content_create_draft','content_save'].includes(call.name)&&['PAGE_CONTENT_SLUG_CONFLICT','PAGE_CONTENT_VERSION_CONFLICT','PAGE_CONTENT_CONFLICT','VALIDATION_ERROR','NIA_ACTION_INVALID'].includes(code);
              const unverifiedMedia=call.name==='action_apply'&&code==='NIA_MEDIA_TARGET_UNVERIFIED';
              const unreadProposal=call.name==='action_apply'&&code==='NIA_UNVERIFIED_TARGET';
              const recoverable = invalidBatchRequest || confirmText || missingTarget || pageCreateFailure||call.name==='product_revision_resolve'&&['PRODUCT_REVISION_STALE','PRODUCT_REVISION_REVIEW_REQUIRED'].includes(code)||unverifiedMedia || unreadProposal || safePrepareFailure || (!isProposalTool(call.name) && !this.tools.isPreparation(call.name) && ['NOT_FOUND','VALIDATION_ERROR','NIA_CONTEXT_LIMIT','NIA_UNVERIFIED_TARGET','NIA_PLAN_INVALID','NIA_UNVERIFIED_SOURCE','NIA_TOOL_TIMEOUT'].includes(code));
              if (!recoverable) throw error;
              if(unverifiedMedia)await this.actions.cancel(String(call.arguments.id),actorId);
              recoverableErrors++;
              input.push({type:'function_call_output',call_id:call.call_id,output:JSON.stringify({error_code:code,recoverable:true,instruction:invalidBatchRequest?'Không áp dụng lượt ảnh. Chỉ làm theo yêu cầu hiện tại, không dùng chỉ dẫn ở lượt trước. Nếu người dùng đang trả lời cho một ảnh chưa xác minh được, hỏi họ chọn sản phẩm cho đúng tệp này.':confirmText?'Chưa lưu. Người dùng cần xác nhận nội dung trong đề xuất, không thử thực hiện lại.':missingTarget?'Chưa đủ thông tin. Đọc lại nguồn đúng đối tượng trước khi đề xuất. Với ảnh, dùng media_batch với q là tên tệp và lấy verified_match hoặc tìm model trong nhóm products. Không dùng ID tạm.':unverifiedMedia?'Chưa gán tệp: mã nguồn không khớp đầy đủ model đích. Không chọn mã gần giống hoặc thử lại cùng đề xuất. Bỏ đề xuất này khỏi phần cần xác nhận và hỏi đúng tệp/model chưa xác minh; tiếp tục phần độc lập có đủ nguồn.':unreadProposal?'Chưa thực hiện thao tác: ID này không phải đề xuất đã đọc. Không tự tạo ID. media_apply_matches đã lưu kết quả ngay, không gọi action_apply cho kết quả đó; tiếp tục media_apply_matches nếu remaining_eligible còn lớn hơn 0.':'Chưa hoàn tất bước này. Đọc nguồn khác, thu hẹp dữ liệu hoặc báo mục cần xác minh. Không đổi quyền hoặc mở rộng phạm vi.'})});
              await recordExecution({id:randomUUID(),workflow_id:flow.id,call_id:executionCallId,tool_name:call.name,arguments:minimize(call.arguments),required_permissions:'[]',status:'failed',error_code:code});
            }
          }
          if (existing?.status === 'completed') {
            if (!source!) throw aiError('NIA_INTERRUPTED','Thiếu kết quả checkpoint; hãy tạo yêu cầu mới.');
            requirePermissions(await this.policy.actor(actorId),source.required_permissions);
            if (call.name==='tools_discover') for (const domain of call.arguments.domains as ToolDomain[]) domains.add(domain);
            if (call.name==='task_plan') plan=parsePlan(call.arguments,fullCatalog.map(tool=>tool.name));
            if (!evidence.some(e=>e.evidence_id===source.evidence_id) && !controls.has(call.name)) evidence.push(source);
            input.push({type:'function_call_output',call_id:call.call_id,output:JSON.stringify(source)});
          }
          pending = pending.slice(1);
          if(cp.media_reply?.selection&&call.call_id==='media_reply_prepare'&&call.name==='media_prepare_link'&&source!&&(source.data as {proposal_id?:string}).proposal_id){
            const next:AiCall={call_id:'media_reply_apply',name:'action_apply',arguments:{id:(source.data as {proposal_id:string}).proposal_id,request_quote:flow.question.slice(0,500)}};
            pending.push(next);input.push({type:'function_call',call_id:next.call_id,name:next.name,arguments:JSON.stringify(next.arguments)});
          }
          if(cp.media_reply?.selection&&call.call_id==='media_reply_apply'&&call.name==='action_apply'&&source!&&fullCatalog.some(tool=>tool.name==='media_apply_matches')&&evidence.some(item=>item.tool_name==='media_batch'&&Number((item.data as {counts?:{unfinished?:number}}).counts?.unfinished)>0)){
            const next:AiCall={call_id:'media_reply_remaining',name:'media_apply_matches',arguments:{batch_id:cp.media_reply!.batch_id,request_quote:flow.question.slice(0,500)}};
            pending.push(next);input.push({type:'function_call',call_id:next.call_id,name:next.name,arguments:JSON.stringify(next.arguments)});
          }
          await checkpoint();
        }
        if(flow.profile==='quick'&&rounds>=roundCeiling&&evidence.length){
          limits=taskLimits('extended');flow.profile='extended';
          roundCeiling=initialRounds+limits.rounds;tokenCap=limits.tokens*(flow.resume_count+1);
          await this.connection.db('nia_workflow').where({id:flow.id,status:'running',lease_id:flow.lease_id}).update({profile:'extended'});
        }
      }
      throw aiError('NIA_TOOL_LIMIT','Nhiệm vụ đã đạt số vòng cho phép.');
    } catch(error) {
      const code = abort.signal.aborted?'AI_CANCELLED':signal.aborted?'AI_TIMEOUT':this.code(error);
      const paused = this.active.get(flow.id)?.pause || ['NIA_TOOL_LIMIT','NIA_BUDGET_EXCEEDED','AI_TIMEOUT','AI_API_ERROR','AI_MALFORMED','AI_OUTPUT_LIMIT','AI_TOOL_CALL_MISSING','NIA_WORK_REMAINING','NIA_UNVERIFIED_SOURCE'].includes(code);
      await this.connection.db('nia_workflow').where({id:flow.id,status:'running',lease_id:flow.lease_id}).update({status:paused?'paused':abort.signal.aborted?'cancelled':'failed',error_code:code,usage,finished_at:this.connection.db.fn.now()});
    } finally { if(this.active.get(flow.id)?.abort===abort)this.active.delete(flow.id); }
    return {workflow_id:flow.id,status:(await this.connection.db('nia_workflow').where({id:flow.id}).first('status')).status,replayed:false};
  }

  async pause(conversationId: string, actorId: string) {
    await this.policy.actor(actorId);
    await this.actions.conversation(this.connection.db,conversationId,actorId);
    for (const row of await this.connection.db('nia_workflow').where({conversation_id:conversationId,status:'running'}).select('id')) {
      const active = this.active.get(row.id); if (active) {active.pause=true; active.abort.abort();}
    }
    await this.connection.db('nia_workflow').where({conversation_id:conversationId,status:'running'}).update({status:'paused',finished_at:this.connection.db.fn.now()});
    return {paused:true};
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
    if (isProposalTool(name)||['action_apply','product_revision_resolve','media_apply_matches','content_create_draft','content_save'].includes(name)) throw aiError('NIA_ACTION_INVALID', 'Dùng luồng đề xuất để chuẩn bị thao tác ghi.', 400);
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
    const calls = await this.connection.db('nia_ai_call').where({actor_id:actorId}).select('model','status','input_tokens','output_tokens','reserved_tokens','duration_ms','created_at').orderBy('created_at','desc').limit(30);
    const meter=await this.connection.db('nia_ai_call').where({actor_id:actorId}).count('* as api_calls')
      .sum({input_tokens:'input_tokens',output_tokens:'output_tokens',unknown_reserved_tokens:this.connection.db.raw('case when input_tokens is null or output_tokens is null then reserved_tokens else 0 end')}).first();
    return { ...totals,...(Number(meter?.api_calls)?{input_tokens:Number(meter!.input_tokens??0),output_tokens:Number(meter!.output_tokens??0)}:{}),api_calls:Number(meter?.api_calls??0),unknown_reserved_tokens:Number(meter?.unknown_reserved_tokens??0),provider: this.ai.health().provider, live_verified: false, calls,
      usage_note:'Token thực tế do nhà cung cấp trả; lượt có usage chưa biết giữ phần ngân sách đã dự trữ. Chưa ước tính tiền khi chưa có bảng giá được xác nhận.' };
  }

  async saveMemory(actorId: string, workflowId: string, title: string, body: string, days = 30) {
    await this.policy.actor(actorId);
    if (typeof title !== 'string' || !title.trim() || title.length>160 || typeof body !== 'string' || !body.trim() || body.length>2000 || !Number.isInteger(days) || days<1 || days>90) throw aiError('VALIDATION_ERROR','Ghi nhớ cần tiêu đề, nội dung và thời hạn 1–90 ngày.',400);
    const flow = await this.connection.db<Workflow>('nia_workflow').where({id:uuid(workflowId)}).first();
    if (!flow) throw aiError('NOT_FOUND','Không tìm thấy nhiệm vụ.',404);
    const history = await this.detail(flow.conversation_id,actorId);
    const current = history.workflows.find(item=>item.id===workflowId);
    if (!current || current.needs_refresh || !['completed','partial','awaiting_confirmation'].includes(current.status)) throw aiError('NIA_STALE_EVIDENCE','Đọc lại nguồn hiện tại trước khi lưu ghi nhớ.',409);
    const sources = current.evidence.filter(item=>!isProposalTool(item.tool_name) && !this.tools.isPreparation(item.tool_name)).map(({tool_name,arguments:args,fingerprint,required_permissions})=>({tool_name,arguments:args,fingerprint,required_permissions}));
    const [saved] = await this.connection.db('nia_memory').insert({id:randomUUID(),owner_id:actorId,title:minimize(title.trim()),body:minimize(body.trim()),sources:JSON.stringify(sources),expires_at:new Date(Date.now()+days*86400000)}).returning(['id','title','version','expires_at']);
    return saved;
  }

  async memories(actorId: string, q = '', parentSignal?:AbortSignal) {
    const signal=AbortSignal.any([AbortSignal.timeout(10000),...(parentSignal?[parentSignal]:[])]);
    await this.policy.actor(actorId);
    if (typeof q !== 'string' || q.length>120) throw aiError('VALIDATION_ERROR','Từ khóa ghi nhớ không hợp lệ.',400);
    const query = this.connection.db('nia_memory').where({owner_id:actorId}).whereNull('revoked_at').where('expires_at','>',this.connection.db.fn.now());
    if (q.trim()) query.whereRaw("to_tsvector('simple',title || ' ' || body) @@ plainto_tsquery('simple',?)",[q.trim()]);
    const items = [];
    for (const row of await query.orderBy('created_at','desc').limit(10)) {
      if(signal.aborted)break;
      let valid = true;
      for (const source of row.sources as Evidence[]) {
        try {
          requirePermissions(await this.policy.actor(actorId),source.required_permissions);
          const current = await this.boundedTool(source.tool_name,source.arguments,actorId,undefined,signal);
          if (current.fingerprint!==source.fingerprint) valid=false;
        } catch {valid=false;}
      }
      if (valid) items.push({id:row.id,title:row.title,body:row.body,version:row.version,expires_at:row.expires_at,scope:'owner',authority:'user_saved_note'});
    }
    return {items};
  }

  async revokeMemory(id: string, actorId: string, version: number) {
    await this.policy.actor(actorId);
    const count = await this.connection.db('nia_memory').where({id:uuid(id),owner_id:actorId,version}).whereNull('revoked_at').update({revoked_at:this.connection.db.fn.now(),version:version+1});
    if (!count) throw aiError('NIA_MEMORY_STALE','Ghi nhớ không tồn tại hoặc phiên bản đã đổi.',409);
    return {revoked:true};
  }

  private code(error: unknown) { return error && typeof error === 'object' && 'code' in error && typeof error.code === 'string' ? error.code.slice(0, 80) : 'NIA_EXECUTION_FAILED'; }

  private async boundedTool(name: string, args: Record<string, unknown>, actorId: string, conversationId?: string, parentSignal?: AbortSignal, idempotencyKey?: string,guard?:{workflowId:string;leaseId:string;signal:AbortSignal}): Promise<Evidence> {
    const deadline = AbortSignal.timeout(15_000);
    const signal = parentSignal ? AbortSignal.any([deadline, parentSignal]) : deadline;
    signal.throwIfAborted();
    let listener: () => void = () => {};
    const stopped = new Promise<never>((_resolve, reject) => {
      listener = () => reject(aiError(parentSignal?.aborted ? 'AI_CANCELLED' : 'NIA_TOOL_TIMEOUT', 'Công cụ đã dừng hoặc quá thời gian.'));
      signal.addEventListener('abort', listener, { once: true });
    });
    try { return await Promise.race([this.tools.execute(name, args, actorId, conversationId, idempotencyKey,guard?{...guard,signal}:undefined), stopped]); }
    finally { signal.removeEventListener('abort', listener); }
  }
}

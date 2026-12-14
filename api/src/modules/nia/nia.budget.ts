import { randomUUID } from 'node:crypto';
import type { KnexService } from '../../db/knex.service';
import { aiError, aiInteger } from './ai.config';
import type { AiResponse } from './ai.provider';
import {taskLimits} from './nia.runtime';

/** Reservations survive crashes. Unknown usage stays charged at its reservation, never false zero. */
export class NiaBudget {
  constructor(private readonly connection: KnexService) {}
  async reserve(model: string, tokens: number, actorId?: string, workflowId?: string) {
    const env = process.env;
    return this.connection.db.transaction(async trx => {
      await trx.raw("SELECT pg_advisory_xact_lock(hashtext('nia-ai-budget'))");
      const start = trx.raw("date_trunc('day',clock_timestamp() at time zone 'Asia/Ho_Chi_Minh') at time zone 'Asia/Ho_Chi_Minh'");
      const base = () => trx('nia_ai_call').where('created_at','>=',start);
      const spent = async (query: ReturnType<typeof base>) => Number((await query.sum({ total: trx.raw('coalesce(input_tokens + output_tokens, reserved_tokens)') }).first())?.total ?? 0);
      const concurrent = await trx('nia_ai_call').where({status:'running'}).where('created_at','>',new Date(Date.now()-300000)).count('* as total').first();
      if (Number(concurrent?.total) >= aiInteger(env,'AI_MAX_CONCURRENT',3,1,20)) throw aiError('NIA_BUSY','Đã đủ số yêu cầu AI đang chạy.',429);
      if (await spent(base()) + tokens > aiInteger(env,'AI_SYSTEM_DAILY_TOKENS',5000000,1000,100000000)) throw aiError('NIA_BUDGET_EXCEEDED','Hệ thống đã chạm hạn mức AI trong ngày.',429);
      if (actorId && await spent(base().where({actor_id:actorId})) + tokens > aiInteger(env,'AI_USER_DAILY_TOKENS',2000000,1000,10000000)) throw aiError('NIA_BUDGET_EXCEEDED','Tài khoản đã chạm hạn mức AI trong ngày.',429);
      if(workflowId) {
        const flow=await trx('nia_workflow').where({id:workflowId}).first('profile','plan','resume_count');
        if(!flow)throw aiError('NOT_FOUND','Không tìm thấy nhiệm vụ cho ngân sách AI.',404);
        const total=await spent(trx('nia_ai_call').where({workflow_id:workflowId}));
        const cap=taskLimits(flow.plan?.steps?.length>2?'extended':flow.profile).tokens*(Number(flow.resume_count??0)+1);
        if(total+tokens>cap)throw aiError('NIA_BUDGET_EXCEEDED','Nhiệm vụ đã hết ngân sách, gồm các lượt chưa biết usage.',429);
      }
      const month = await spent(trx('nia_ai_call').where('created_at','>=',trx.raw("date_trunc('month',clock_timestamp() at time zone 'Asia/Ho_Chi_Minh') at time zone 'Asia/Ho_Chi_Minh'")));
      if (month + tokens > aiInteger(env,'AI_SYSTEM_MONTHLY_TOKENS',50000000,1000,1000000000)) throw aiError('NIA_BUDGET_EXCEEDED','Hệ thống đã chạm hạn mức AI trong tháng.',429);
      const id = randomUUID();
      await trx('nia_ai_call').insert({id, actor_id:actorId ?? null, workflow_id:workflowId ?? null, model, status:'running',reserved_tokens:tokens});
      return id;
    });
  }
  async finish(id: string, response: AiResponse | null, error: unknown, elapsed: number) {
    const code = error && typeof error === 'object' && 'code' in error ? String(error.code).slice(0,80) : 'AI_REQUEST_FAILED';
    await this.connection.db('nia_ai_call').where({id,status:'running'}).update({status:response?'completed':'unknown',
      input_tokens:response?.usage.input_tokens ?? null, output_tokens:response?.usage.output_tokens ?? null,
      error_code:response?null:code, duration_ms:elapsed, finished_at:this.connection.db.fn.now()});
  }
}

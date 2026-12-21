import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { readMail } from './mailSettings';
import { randomUUID } from 'node:crypto';
import { KnexService } from '../../db/knex.service';
import { lockEffectiveActors } from '../../common/permissions/effective-access';
import { canDeliverNotification, type NotificationSource } from './operationsPolicy';
import {isMandatoryAccountRule} from './accountSecurityPolicy';
import { loadSources, operationsActor } from './operationsSources';

export interface OutboxLease { event_id: string; lease_token: string; attempts: number }
class LeaseLost extends Error {}

// An assignee can also be a dispatcher. Deliver each event once per person,
// using the highest priority among the rules they actually qualify for.
const priorityRank: Record<string, number> = { critical: 2, action_required: 1, info: 0 };

/** No AI dependency. PostgreSQL owns delivery, retries, leases and recipient state. */
@Injectable()
export class OperationsWorker implements OnModuleInit, OnModuleDestroy {
  private timer?: NodeJS.Timeout;
  private running?: Promise<void>;
  private closing = false;
  constructor(private readonly connection: KnexService) {}
  onModuleInit() {
    this.timer = setInterval(() => {
      if (!this.closing && !this.running) this.running = this.tick().catch(() => {
        // Database unavailable: leave durable rows for the next tick.
      }).finally(() => { this.running = undefined; });
    }, 2000);
    this.timer.unref();
  }
  async onModuleDestroy() { this.closing = true; clearInterval(this.timer); await this.running; }
  private async tick() {
    for (const job of await this.claim()) {
      if (this.closing) break;
      try { await this.process(job); } catch { await this.fail(job); }
    }
  }
  async claim(limit = 5, onlyEvents?: readonly string[]): Promise<OutboxLease[]> {
    if (!Number.isInteger(limit) || limit < 1 || limit > 50 || onlyEvents && onlyEvents.length > 50) throw new Error('OUTBOX_BATCH_LIMIT');
    return this.connection.db.transaction(async trx => {
      const expired = trx('event_outbox').where({state:'processing'}).where('attempts','>=',8).where('lease_until','<=',trx.raw('clock_timestamp()'));
      if (onlyEvents) expired.whereIn('event_id',[...onlyEvents]);
      await expired.update({state:'failed',error_code:'LEASE_RETRY_EXHAUSTED',lease_token:null,lease_until:null});
      const query = trx('event_outbox').where('attempts','<',8).where(builder => builder
        .where(sub => sub.where({state:'pending'}).where('available_at','<=',trx.raw('clock_timestamp()')))
        .orWhere(sub => sub.where({state:'processing'}).where('lease_until','<=',trx.raw('clock_timestamp()'))))
        .orderBy('available_at').orderBy('event_id').forUpdate().skipLocked().limit(limit).select('event_id','attempts');
      if (onlyEvents) query.whereIn('event_id',[...onlyEvents]);
      const rows = await query, result: OutboxLease[] = [];
      for (const row of rows) {
        const lease_token = randomUUID();
        await trx('event_outbox').where({event_id:row.event_id}).update({state:'processing',attempts:row.attempts+1,lease_token,lease_until:trx.raw("clock_timestamp()+interval '30 seconds'"),error_code:null});
        result.push({event_id:row.event_id,lease_token,attempts:row.attempts+1});
      }
      return result;
    });
  }
  async process(job: OutboxLease) {
    try {
      await this.connection.db.transaction(async trx => {
        const event = await trx('business_event').where({id:job.event_id}).first();
        if (!event) throw new Error('EVENT_MISSING');
        const approval = event.type === 'status_changed' && event.payload.followup_action === 'approve';
        const types = approval ? [event.type, 'commission_approved'] : [event.type];
        const matching = await trx('operations_notification_rule')
          .where({source_module:event.source_module,active:true})
          .whereRaw('jsonb_exists_any(event_types, ?::text[])',[types]).orderBy('id');
        // Retain the status event for history and other audiences. The assignee gets the approval itself.
        const hasApproval = approval && matching.some(rule =>
          rule.strategy === 'assignee' && rule.event_types.includes('commission_approved'));
        const rules = matching.filter(rule => rule.event_types.includes(event.type) &&
          !(hasApproval && rule.strategy === 'assignee'));
        // Default manager rules also work when accounts are seeded after migrations.
        // Once edited, the configured recipient list takes precedence.
        const usesManagers = (rule: {code:string;version:number}) =>
          rule.version === 1 && /^(contact|quote)_(care_dispatch|followup_review)$/.test(rule.code);
        const managerIds = rules.some(usesManagers)
          ? await trx('admin_user_role as ur').join('admin_role as role','role.id','ur.admin_role_id')
              .where('role.code','super_admin').pluck('ur.admin_user_id')
          : [];
        const discovered = (await loadSources(trx,event.source_module as NotificationSource,[event.source_record_id])).get(event.source_record_id);
        const ids = new Set<string>();
        for (const rule of rules) {
          if (usesManagers(rule)) managerIds.forEach(id=>ids.add(id));
          else if(rule.strategy==='subject'&&event.source_module==='account')ids.add(event.source_record_id);
          else if (rule.strategy === 'assignee' && discovered?.assigned_to != null) {
            const users = await trx('admin_user').where({logic_user_id:discovered.assigned_to}).select('id'); users.forEach(user => ids.add(user.id));
          } else if (rule.strategy === 'creator' && discovered?.creator_id) ids.add(discovered.creator_id);
          else if (['reviewers','dispatchers'].includes(rule.strategy)) for (const id of rule.recipient_ids) ids.add(id);
        }
        // Same order as business writes: all roles, all accounts, source, then delivery rows.
        const actors = await lockEffectiveActors(trx,[...ids]);
        const preferences=ids.size?await trx('operations_notification_preference').whereIn('admin_user_id',[...ids]).where({source_module:event.source_module}).whereIn('event_type',['*',event.type]).orderByRaw("CASE WHEN event_type='*' THEN 1 ELSE 0 END").select('admin_user_id','enabled','event_type'):[];
        const currentRules = rules.length ? await trx('operations_notification_rule').whereIn('id',rules.map(rule=>rule.id)).orderBy('id').forShare().select('*') : [];
        if (rules.some(rule=>currentRules.find(current=>current.id===rule.id)?.version!==rule.version)) throw new Error('RULE_CHANGED');
        const source = (await loadSources(trx,event.source_module as NotificationSource,[event.source_record_id],true)).get(event.source_record_id);
        const lease = await trx('event_outbox').where({event_id:job.event_id,state:'processing',lease_token:job.lease_token}).where('lease_until','>',trx.raw('clock_timestamp()')).forUpdate().first();
        if (!lease) return;
        let slaValid=true;
        if(event.type==='followup_due' && ['contact','quote'].includes(event.source_module)){
          const current=await trx('request_followup').where(event.source_module+'_id',event.source_record_id)
            .where('appointment',event.payload.appointment).first('id');
          slaValid=!!current;
          if(current){
            const last=await trx('request_followup_entry').where({followup_id:current.id})
              .whereIn('action',['schedule','reschedule','start_aftercare']).orderBy('id','desc').first('id','action');
            slaValid=event.payload.schedule_entry != null
              ? String(last?.id)===String(event.payload.schedule_entry)
              : last?.action==='schedule';
          }
        }
        if(['sla_reminder','sla_escalated'].includes(event.type)){
          const sla=await trx('operations_sla_rule').where({id:event.payload.sla_rule_id,enabled:true,version:event.payload.sla_rule_version}).forShare().first('id');
          slaValid=!!sla;
        }
        const useEmail = source && slaValid && ['contact','quote'].includes(source.module) && (await readMail(trx,true)).enabled;
        const delivered = new Set<string>();
        currentRules.sort((a,b) => priorityRank[b.priority] - priorityRank[a.priority] ||
          Number(b.strategy === 'assignee') - Number(a.strategy === 'assignee'));
        if (source && slaValid) for (const rule of currentRules) {
          if (usesManagers(rule)) rule.recipient_ids = managerIds;
          const recipients: string[] = [];
          for (const actor of actors.values()) {
            if (delivered.has(actor.id)) continue;
            if (event.type==='interaction_recorded' && !actor.permissions.includes(`${source.module}_interaction.read`)) continue;
            if (!canDeliverNotification(operationsActor(actor),source,event,rule)) continue;
            if (!isMandatoryAccountRule(rule)&&preferences.find(preference=>preference.admin_user_id===actor.id)?.enabled === false) continue;
            recipients.push(actor.id);
            delivered.add(actor.id);
          }
          if (!recipients.length) continue;
          const priority=['sla_reminder','sla_escalated'].includes(event.type)&&['info','action_required','critical'].includes(event.payload.priority)?event.payload.priority:rule.priority;
          const inserted = await trx('operations_notification').insert({id:randomUUID(),event_id:event.id,rule_id:rule.id,source_module:source.module,source_record_id:source.id,type:event.type,strategy:rule.strategy,recipient_ids:JSON.stringify(rule.recipient_ids),priority,mandatory:isMandatoryAccountRule(rule)}).onConflict(['event_id','rule_id']).ignore().returning('id');
          const notification = inserted[0] ?? await trx('operations_notification').where({event_id:event.id,rule_id:rule.id}).first('id');
          await trx('operations_notification_recipient').insert(recipients.map(id=>({notification_id:notification.id,admin_user_id:id,...(useEmail?{email_due:trx.fn.now()}:{})}))).onConflict(['notification_id','admin_user_id']).ignore();
        }
        const committed = await trx('event_outbox').where({event_id:job.event_id,state:'processing',lease_token:job.lease_token}).where('lease_until','>',trx.raw('clock_timestamp()')).update({state:'completed',completed_at:trx.fn.now(),lease_token:null,lease_until:null,error_code:null});
        if (!committed) throw new LeaseLost();
      });
    } catch (error) { if (!(error instanceof LeaseLost)) throw error; }
  }
  async fail(job: OutboxLease) {
    // Do not persist exception messages: they can contain SQL or customer data.
    await this.connection.db('event_outbox').where({event_id:job.event_id,state:'processing',lease_token:job.lease_token}).update({state:job.attempts>=8?'failed':'pending',error_code:'DELIVERY_FAILED',available_at:this.connection.db.raw("clock_timestamp()+(? * interval '1 second')",[Math.min(900,5*2**Math.min(job.attempts,8))]),lease_token:null,lease_until:null});
  }
}

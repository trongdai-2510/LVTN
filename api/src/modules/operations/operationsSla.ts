import { Injectable,OnModuleInit,OnModuleDestroy } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { KnexService } from '../../db/knex.service';
import { normalizeSlaRule } from './operationsRules';
import { loadSources } from './operationsSources';
import { evaluateRequestDeadline,addWorkingMinutes } from './slaCalendar';
import { appendBusinessEvent } from './operationsEvents';
import { workState,type WorkSource } from './operationsPolicy';
type Deadline={source_record_id:string;state:string;due_at:string|null;anchor_at:string|null};
const iso=(value:unknown)=>value instanceof Date?value.toISOString():String(value);

@Injectable()
export class OperationsSla implements OnModuleInit,OnModuleDestroy {
  private timer?:NodeJS.Timeout;
  private running?:Promise<void>;
  private closing=false;
  constructor(private readonly connection:KnexService){}
  onModuleInit(){this.timer=setInterval(()=>{if(!this.closing&&!this.running)this.running=this.scan().catch(()=>{}).finally(()=>{this.running=undefined;});},5000);this.timer.unref();}
  async onModuleDestroy(){this.closing=true;clearInterval(this.timer);await this.running;}
  async scan(){
    const rules=await this.connection.db('operations_sla_rule as r').leftJoin('operations_sla_scan as s','s.rule_id','r.id').where('r.enabled',true).where(due=>due.whereNull('s.rule_id').orWhere('s.next_scan_at','<=',this.connection.db.raw('clock_timestamp()'))).orderBy('s.next_scan_at','asc','first').orderBy('r.id').limit(20).select('r.id');
    for(const rule of rules){
      if(this.closing)break;
      await this.connection.db('operations_sla_scan').insert({rule_id:rule.id}).onConflict('rule_id').ignore();
      try{
        await this.connection.db.transaction(async trx=>{
          const checkpoint=await trx('operations_sla_scan').where({rule_id:rule.id}).where('next_scan_at','<=',trx.raw('clock_timestamp()')).forUpdate().skipLocked().first();if(!checkpoint)return;
          const current=await trx('operations_sla_rule').where({id:rule.id,enabled:true}).first('source_module');if(!current)return;
          const table={contact:'contact_request',quote:'quote_request',import:'import_batch',product_revision:'product_group_revision',media:'media_intake_batch',page_content:'page_content',project:'project',service:'service'}[current.source_module as WorkSource];if(!table)throw new Error('SLA_SOURCE_INVALID');
          const query=trx(table).select('id').orderBy('id').limit(50);if(checkpoint.last_source_id)query.where('id','>',checkpoint.last_source_id);
          const sources=await query;
          await this.evaluate(rule.id,sources.map(row=>row.id),new Date().toISOString(),trx);
          await trx('operations_sla_scan').where({rule_id:rule.id}).update({last_source_id:sources.length===50?sources.at(-1)!.id:null,next_scan_at:trx.raw(sources.length===50?'clock_timestamp()':"clock_timestamp()+interval '30 seconds'"),last_evaluated_at:trx.fn.now(),error_code:null});
        });
      }catch{await this.connection.db('operations_sla_scan').where({rule_id:rule.id}).update({error_code:'SLA_EVALUATION_FAILED',next_scan_at:this.connection.db.raw("clock_timestamp()+interval '60 seconds'")});}
    }
  }
  async evaluate(ruleId:string,ids:readonly string[],now=new Date().toISOString(),transaction?:import('knex').Knex.Transaction):Promise<Deadline[]> {
    if(ids.length>50||!Number.isFinite(Date.parse(now)))throw new Error('SLA_EVALUATION_LIMIT');
    const run=async(trx:import('knex').Knex.Transaction)=>{
      const row=await trx('operations_sla_rule').where({id:ruleId}).forShare().first();if(!row)return[];
      const rule=normalizeSlaRule({...row.config,enabled:row.enabled});if(rule.source_module!==row.source_module)throw new Error('SLA_SOURCE_INVALID');
      const sources=await loadSources(trx,rule.source_module,ids,true);
      const history=await trx('business_event').where({source_module:rule.source_module}).whereIn('source_record_id',[...ids]).whereIn('type',['assignee_changed','internal_note_added','interaction_recorded','status_changed','review_requested']).orderBy('sequence').limit(15001).select('source_record_id','type','occurred_at','payload');
      const results:Deadline[]=[];
      for(const source of sources.values()){
        const events=history.filter(event=>event.source_record_id===source.id);
        let result:Omit<Deadline,'source_record_id'>;
        if(!rule.enabled)result={state:'disabled',due_at:null,anchor_at:null};
        else if(!rule.statuses.includes(source.status)||workState(source)==='done')result={state:'resolved',due_at:null,anchor_at:null};
        else if(workState(source)==='blocked')result={state:'blocked',due_at:null,anchor_at:null};
        else if(history.length>15000||events.length>1000)result={state:'insufficient_data',due_at:null,anchor_at:null};
        else result=evaluateRequestDeadline(rule,source,events.map(event=>({type:event.type,occurred_at:iso(event.occurred_at),outcome:event.payload.outcome,next_status:event.payload.next_status})),now);
        await trx('operations_deadline').insert({rule_id:row.id,source_module:source.module,source_record_id:source.id,source_version:String(source.version),rule_version:row.version,...result,evaluated_at:trx.fn.now()}).onConflict(['rule_id','source_module','source_record_id']).merge();
        results.push({source_record_id:source.id,...result});
        if(result.state!=='overdue'||!result.due_at)continue;
        const bucket=Math.floor((Date.parse(now)-Date.parse(result.due_at))/(rule.reminder_minutes*60000));
        const escalated=rule.escalation_after_minutes!==null&&Date.parse(now)>=Date.parse(addWorkingMinutes(result.due_at,rule.escalation_after_minutes,rule.calendar));
        const type=escalated?'sla_escalated':'sla_reminder';
        const dedupe=createHash('sha256').update(JSON.stringify([row.id,row.version,source.module,source.id,result.anchor_at,result.due_at,type,bucket])).digest('hex');
        await trx.raw('select pg_advisory_xact_lock(hashtext(?))',[`sla:${dedupe}`]);
        if(await trx('operations_event_dedupe').where({dedupe_key:dedupe}).first('event_id'))continue;
        const eventId=await appendBusinessEvent(trx,rule.source_module,source.id,type,null,{sla_rule_id:row.id,sla_rule_version:row.version,source_version:String(source.version),due_at:result.due_at,cadence_bucket:bucket,priority:escalated?'critical':rule.priority});
        await trx('operations_event_dedupe').insert({dedupe_key:dedupe,event_id:eventId});
      }
      return results;
    };
    return transaction?run(transaction):this.connection.db.transaction(run);
  }
}

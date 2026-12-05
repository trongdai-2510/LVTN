import { randomUUID } from 'node:crypto';
import type { Knex } from 'knex';
import type { WorkSource } from './operationsPolicy';
import {AppError} from '../../common/errors/app-error';
import {ACCOUNT_SECURITY_RULE_CODE,accountSecurityEventTypes,accountSecurityPayload,isMandatoryAccountRule} from './accountSecurityPolicy';
const references={contact:'contact_id',quote:'quote_id',import:'import_batch_id',product_revision:'product_revision_id',media:'media_batch_id',page_content:'page_content_id',project:'project_id',service:'service_id',account:'account_id'} as const;
export async function appendBusinessEvent(trx:Knex.Transaction,source:WorkSource,id:string,type:string,actorId:string|null,payload:Record<string,unknown>={}) {
  if((source as string)==='account')throw new AppError({code:'VALIDATION_ERROR',message:'Thay đổi bảo mật phải được ghi cùng thông báo bắt buộc.',statusCode:400});
  const eventId=randomUUID();
  await trx('business_event').insert({id:eventId,source_module:source,source_record_id:id,[references[source]]:id,type,actor_id:actorId,payload:JSON.stringify(payload)});
  await trx('event_outbox').insert({event_id:eventId});
  return eventId;
}

/** Fixed subject channel: persist even while the subject is locked. Auth and
 * current source checks still govern every later read. No password/PII payload. */
export async function appendAccountSecurityEvent(trx:Knex.Transaction,accountId:string,type:string,actorId:string,payload:Record<string,unknown>){
  return(await appendAccountSecurityEvents(trx,[accountId],type,actorId,payload))[0];
}
export async function appendAccountSecurityEvents(trx:Knex.Transaction,accountIds:readonly string[],type:string,actorId:string,payload:Record<string,unknown>){
  if(!accountSecurityEventTypes.includes(type as typeof accountSecurityEventTypes[number]))throw new AppError({code:'VALIDATION_ERROR',message:'Loại sự kiện bảo mật chưa hợp lệ.',statusCode:400});
  const safe=accountSecurityPayload(payload);
  const ids=[...new Set(accountIds)].sort();if(!ids.length)return[];
  const rule=await trx('operations_notification_rule').where({code:ACCOUNT_SECURITY_RULE_CODE}).forShare().first();
  if(!rule||rule.source_module!=='account'||rule.priority!=='critical'||!isMandatoryAccountRule(rule)||!rule.event_types.includes(type))throw new AppError({code:'ACCOUNT_SECURITY_POLICY_UNAVAILABLE',message:'Chính sách thông báo bảo mật chưa sẵn sàng. Thao tác chưa được lưu.',statusCode:503});
  const output:string[]=[];
  for(let offset=0;offset<ids.length;offset+=500){
    const rows=ids.slice(offset,offset+500).map(accountId=>({accountId,eventId:randomUUID(),notificationId:randomUUID()}));output.push(...rows.map(row=>row.eventId));
    await trx('business_event').insert(rows.map(row=>({id:row.eventId,source_module:'account',source_record_id:row.accountId,account_id:row.accountId,type,actor_id:actorId,payload:JSON.stringify(safe)})));
    await trx('event_outbox').insert(rows.map(row=>({event_id:row.eventId})));
    await trx('operations_notification').insert(rows.map(row=>({id:row.notificationId,event_id:row.eventId,rule_id:rule.id,source_module:'account',source_record_id:row.accountId,type,strategy:'subject',recipient_ids:'[]',priority:'critical',mandatory:true})));
    await trx('operations_notification_recipient').insert(rows.map(row=>({notification_id:row.notificationId,admin_user_id:row.accountId})));
  }
  return output;
}

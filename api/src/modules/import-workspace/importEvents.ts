import {createHash} from 'node:crypto';
import type {Knex} from 'knex';
import type {CurrentUser} from '../../common/auth/auth.types';
import {authorizeEffectiveActor} from '../../common/permissions/effective-access';
import {appendBusinessEvent} from '../operations/operationsEvents';
export async function authorizeImportOperation(trx:Knex.Transaction,user:CurrentUser|null|undefined,permission:string){if(user)await authorizeEffectiveActor(trx,user.id,['import.read',permission]);}
/** Ignore bookkeeping timestamps so a repeated identical review has no new
 * business event. Raw values only feed the hash; they never enter payloads. */
export async function importEventState(trx:Knex.Transaction,batchId:string){
  const hash=createHash('sha256');
  for(const table of ['import_batch','pending_product_group','pending_variant','data_conflict']){
    const row=await trx(`${table} as s`).where(table==='import_batch'?'s.id':'s.import_batch_id',batchId).select(trx.raw("coalesce(jsonb_agg(to_jsonb(s)-ARRAY['updated_at','created_at','reviewed_at','validated_at']::text[] order by s.id),'[]'::jsonb)::text as state")).first();hash.update(table).update(row.state);
  }
  return hash.digest('hex');
}
export async function recordImportChange(trx:Knex.Transaction,batchId:string,type:string,actorId:string|null,before:string,payload:Record<string,unknown>){
  const after=await importEventState(trx,batchId);if(after===before)return null;
  // Callers hold the batch row lock before capturing state. An identical retry
  // sees the current state and emits nothing; a later A→B→A→B cycle is real.
  return appendBusinessEvent(trx,'import',batchId,type,actorId,payload);
}
/** A failed attempt changes no business rows. Keep each error log, but notify
 * once while the same source and error condition remain unresolved. */
export async function recordImportFailure(trx:Knex.Transaction,batchId:string,actorId:string,code:string,stage:string){
  const errorCode=/^[A-Z0-9_]{1,80}$/.test(code)?code:'IMPORT_APPLY_FAILED',failedStage=/^[a-z_]{1,80}$/.test(stage)?stage:'unknown',state=await importEventState(trx,batchId);
  // Scope deduplication to the current review episode. A later real review
  // can return to identical values and must still surface a new failure.
  const reviewed=await trx('business_event').where({import_batch_id:batchId}).whereIn('type',['applied','review_decided','review_requested']).orderBy('sequence','desc').first('sequence');
  const key=`import-failure:${batchId}:${createHash('sha256').update(JSON.stringify([state,errorCode,reviewed?.sequence??null])).digest('hex')}`;
  const prior=await trx('operations_event_dedupe').where({dedupe_key:key}).first('event_id');if(prior)return String(prior.event_id);
  const eventId=await appendBusinessEvent(trx,'import',batchId,'apply_failed',actorId,{error_code:errorCode,failed_stage:failedStage});await trx('operations_event_dedupe').insert({dedupe_key:key,event_id:eventId});return eventId;
}

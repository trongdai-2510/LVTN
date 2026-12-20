import {createHash} from 'node:crypto';
import type {Knex} from 'knex';
import {appendBusinessEvent} from '../operations/operationsEvents';

type Database=Knex|Knex.Transaction;
const unresolved = "(mi.status='unmatched' or (mi.status='suggested' and jsonb_array_length(mi.candidates)>1))";
const issue = `(${unresolved} or mi.status='failed' or (mi.status='confirmed' and mi.error_message is not null))`;
export function mediaBlockedSql(db:Database,alias='s'){return db.raw(`exists(select 1 from media_intake_item mi where mi.batch_id=?? and ${issue})`,[`${alias}.id`]);}
export async function mediaHasIssues(db:Database,batchId:string){return Boolean(await db('media_intake_item as mi').where('mi.batch_id',batchId).whereRaw(issue).first('mi.id'));}
export async function mediaCountersMany(db:Database,batchIds:readonly string[]){
  if(!batchIds.length)return new Map<string,MediaCounts>();
  const rows=await db('media_intake_item as mi').whereIn('mi.batch_id',[...batchIds]).groupBy('mi.batch_id').select('mi.batch_id',db.raw(`count(*) as total_files,
    count(*) filter(where mi.status='applied') as processed_files,
    count(*) filter(where mi.status='skipped') as skipped_files,
    count(*) filter(where ${unresolved}) as unmatched_files,
    count(*) filter(where mi.status='failed' or (mi.status='confirmed' and mi.error_message is not null)) as failed_files,
    count(*) filter(where mi.analyzed_at is not null) as analyzed_files`));
  return new Map(rows.map(row=>[String(row.batch_id),Object.fromEntries(Object.entries(row).filter(([key])=>key!=='batch_id').map(([key,value])=>[key,Number(value)])) as MediaCounts]));
}
type MediaCounts=Record<'total_files'|'processed_files'|'skipped_files'|'unmatched_files'|'failed_files'|'analyzed_files',number>;
export async function mediaCounters(db:Database,batchId:string):Promise<MediaCounts>{return(await mediaCountersMany(db,[batchId])).get(batchId)??{total_files:0,processed_files:0,skipped_files:0,unmatched_files:0,failed_files:0,analyzed_files:0};}
/** Caller holds the batch row lock. Issue and completion facts are committed
 * with the actual item mutation; explicit batch commands add one final summary.
 * Intermediate files do not each generate a notification or history entry. */
export async function reconcileMediaState(trx:Knex.Transaction,batchId:string,actorId:string|null,options:{beforeIssue?:boolean;summary?:boolean}={}){
  const batch=await trx('media_intake_batch').where({id:batchId}).first('status');if(!batch||batch.status==='archived')return null;
  const counts=await mediaCounters(trx,batchId),hasIssue=counts.failed_files+counts.unmatched_files>0;
  const status=counts.total_files>0&&counts.processed_files+counts.skipped_files===counts.total_files?'applied':counts.processed_files+counts.skipped_files>0?'partially_applied':'open';
  if(batch.status!==status)await trx('media_intake_batch').where({id:batchId}).update({status,updated_at:trx.fn.now()});
  const type=status==='applied'?'media_completed':options.beforeIssue===false&&hasIssue?'media_attention':options.summary||options.beforeIssue===true&&!hasIssue?'media_progress':null;
  const meaningful=counts.analyzed_files+counts.processed_files+counts.skipped_files+counts.failed_files+counts.unmatched_files>0||options.beforeIssue===true&&!hasIssue;
  if(!type||!counts.total_files||!meaningful)return null;
  const rows=await trx('media_intake_item').where({batch_id:batchId}).orderBy('id').select('id','status','confirmed_at','applied_result',trx.raw('error_message is not null as has_error'),trx.raw("md5(coalesce(decision::text,'')) as decision_fingerprint"));
  const fingerprint=createHash('sha256').update(JSON.stringify(rows)).digest('hex');
  const prior=await trx('business_event').where({media_batch_id:batchId}).whereIn('type',['media_completed','media_attention','media_progress']).orderBy('sequence','desc').first('payload');
  if(prior?.payload?.state_fingerprint===fingerprint)return null;
  const revisions=new Set<string>();
  for(const row of rows)for(const value of (Array.isArray(row.applied_result)?row.applied_result:[])as unknown[]){
    if(value&&typeof value==='object'&&'review_status'in value&&value.review_status==='pending_review'&&'revision_id'in value&&typeof value.revision_id==='string')revisions.add(value.revision_id);
  }
  return appendBusinessEvent(trx,'media',batchId,type,actorId,{...counts,pending_product_revisions:revisions.size,state_fingerprint:fingerprint});
}

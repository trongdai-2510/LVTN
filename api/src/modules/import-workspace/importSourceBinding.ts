import type {Knex} from 'knex';

/** Bind before an editable staging code changes. Identity edits never rewrite
 * the source link; ambiguous duplicate source rows remain unbound and blocked. */
export async function bindPendingVariantSource(trx:Knex.Transaction,pending:{id:string;import_batch_id:string;external_code:string|null}){
  const prior=await trx('import_pending_source').where({pending_variant_id:pending.id}).first();if(prior)return prior;
  if(!pending.external_code)return null;
  const rows=await trx('raw_data').where({import_batch_id:pending.import_batch_id,external_code:pending.external_code}).whereNull('deleted_at').orderBy('id').forShare().limit(2).select('id');
  if(rows.length!==1)return null;
  await trx('import_pending_source').insert({pending_variant_id:pending.id,raw_data_id:rows[0].id,import_batch_id:pending.import_batch_id}).onConflict('pending_variant_id').ignore();
  return trx('import_pending_source').where({pending_variant_id:pending.id}).first();
}

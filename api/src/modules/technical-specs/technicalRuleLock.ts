import type {Knex} from 'knex';

/** Actor grants precede this catalog lock; product/family/rule locks follow it.
 * Shared bulk readers retain it through their business/result/audit commit. */
export async function lockTechnicalRuleCatalog(trx:Knex.Transaction,mode:'read'|'write'){
  const query=mode==='read'?'SELECT pg_advisory_xact_lock_shared(hashtextextended(?,0))':'SELECT pg_advisory_xact_lock(hashtextextended(?,0))';
  await trx.raw(query,['technical-spec-rule-catalog']);
}

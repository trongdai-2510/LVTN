import { randomUUID } from 'node:crypto';
import type { Knex } from 'knex';
import { authorizeEffectiveActor } from '../../common/permissions/effective-access';
import { requestError, type RequestSource } from './requestWorkPolicy';

export interface RequestMutationContext { actor_id: string; expected_version?: number; request_key?: string }

export async function authorizedRequestActor(trx: Knex.Transaction, actorId: string, permissions: readonly string[]) {
  return authorizeEffectiveActor(trx, actorId, permissions);
}

export async function appendRequestEvent(trx: Knex.Transaction, source: RequestSource, id: string, type: string, actorId: string | null, payload: Record<string, unknown> = {}) {
  const eventId = randomUUID();
  await trx('business_event').insert({ id: eventId, source_module: source, source_record_id: id, [source === 'contact' ? 'contact_id' : 'quote_id']: id, type, actor_id: actorId, payload: JSON.stringify(payload) });
  await trx('event_outbox').insert({ event_id: eventId });
  return eventId;
}

export async function reserveRequestMutation(trx: Knex.Transaction, actorId: string, key: string, hash: string, operation: string) {
  const resultId = randomUUID();
  const inserted = await trx('request_mutation').insert({ actor_id: actorId, request_key: key, content_hash: hash, operation, result_id: resultId }).onConflict(['actor_id','request_key']).ignore().returning('result_id');
  if (inserted.length) return { id: resultId, replayed: false };
  const previous = await trx('request_mutation').where({ actor_id: actorId, request_key: key }).first('content_hash','result_id');
  if (!previous || previous.content_hash !== hash) throw requestError('REQUEST_KEY_CONFLICT', 'Mã xác nhận đã được dùng cho nội dung hoặc yêu cầu khác.', 409);
  return { id: String(previous.result_id), replayed: true };
}

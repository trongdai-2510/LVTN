import { Injectable } from '@nestjs/common';
import { KnexService } from '../../db/knex.service';
import { appendRequestEvent, authorizedRequestActor, reserveRequestMutation } from './requestEvents';
import { interactionHash, normalizeInteraction, requestError, requestTimelineCursor, type RequestSource } from './requestWorkPolicy';

@Injectable()
export class RequestWorkService {
  constructor(private readonly connection: KnexService) {}
  source(value: string): RequestSource {
    if (value !== 'contact' && value !== 'quote') throw requestError('VALIDATION_ERROR', 'Loại yêu cầu chưa hợp lệ.');
    return value;
  }
  async record(source: RequestSource, id: string, actorId: string, input: Record<string, unknown>) {
    const normalized = normalizeInteraction(input);
    return this.connection.db.transaction(async trx => {
      const actor = await authorizedRequestActor(trx, actorId, [`${source}.read`,`${source}_interaction.create`]);
      const parent = await trx(`${source}_request`).where({ id }).forUpdate().first('id','assigned_to','deleted_at');
      if (!parent || (!actor.roles.includes('super_admin') && parent.assigned_to !== actor.logic_user_id)) throw requestError('NOT_FOUND', 'Không tìm thấy yêu cầu.', 404);
      if (parent.deleted_at) throw requestError('REQUEST_ARCHIVED', 'Không thể ghi tương tác vào yêu cầu đã lưu trữ.', 409);
      const reserved = await reserveRequestMutation(trx, actorId, normalized.request_key, interactionHash(source, id, normalized), 'interaction_recorded');
      if (!reserved.replayed) {
        const { request_key, ...content } = normalized;
        await trx('request_interaction').insert({ id: reserved.id, [`${source}_id`]: id, actor_id: actorId, request_key, content_hash: interactionHash(source, id, normalized), ...content });
        await trx(`${source}_request`).where({ id }).update({ updated_at: trx.fn.now() });
        await appendRequestEvent(trx, source, id, 'interaction_recorded', actorId, { interaction_id: reserved.id, outcome: normalized.outcome });
        await trx('audit_log').insert({ entity_type: `${source}_request`, entity_id: id, actor_id: actorId, action: 'update', new_value: JSON.stringify({ interaction_id: reserved.id }), changed_fields: ['interaction'] });
      }
      return { interaction_id: reserved.id, replayed: reserved.replayed };
    });
  }
  async timeline(source: RequestSource, id: string, actorId: string, before?: string) {
    before=requestTimelineCursor(before);
    return this.connection.db.transaction(async trx => {
      const actor = await authorizedRequestActor(trx, actorId, [`${source}.read`]);
      const parent = await trx(`${source}_request`).where({ id }).first('id','assigned_to','created_at','deleted_at','version');
      if (!parent || (!actor.roles.includes('super_admin') && parent.assigned_to !== actor.logic_user_id)) throw requestError('NOT_FOUND', 'Không tìm thấy yêu cầu.', 404);
      const canReadInteractions = actor.permissions.includes(`${source}_interaction.read`);
      const query = trx('business_event as e').leftJoin('admin_user as a','a.id','e.actor_id').where({ 'e.source_module': source, 'e.source_record_id': id });
      if (!canReadInteractions) query.whereNot('e.type','interaction_recorded');
      if (before) query.where('e.sequence','<',before);
      const events = await query.select('e.id','e.sequence','e.type','e.payload','e.occurred_at','a.display_name as actor_name').orderBy('e.sequence','desc').limit(51);
      const items = events.slice(0,50);
      const interactionIds = items.flatMap(e => e.type === 'interaction_recorded' && typeof e.payload?.interaction_id === 'string' ? [e.payload.interaction_id] : []);
      const interactions = canReadInteractions && interactionIds.length ? await trx('request_interaction').whereIn('id',interactionIds).select('id','channel','outcome','occurred_at','created_at','summary','needed_info','next_step') : [];
      const notes = await trx(`${source}_internal_note as n`).leftJoin('admin_user as a','a.logic_user_id','n.added_by').where(`n.${source}_id`,id).whereNull('n.deleted_at').select('n.id','n.note_text','n.created_at','a.display_name as actor_name').orderBy('n.created_at','desc').limit(50);
      return { items, interactions, internal_notes: notes, source_version: parent.version, has_detailed_history: items.length > 0, notice: items.length ? null : 'Chưa có dữ liệu lịch sử chi tiết. Ghi chú cũ có thời điểm được lưu riêng, không suy ra thời điểm đã liên hệ khách.', next_cursor: events.length > 50 ? String(items[items.length - 1].sequence) : null };
    });
  }
}

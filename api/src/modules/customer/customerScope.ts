import type { Knex } from 'knex';
import type { CurrentUser } from '../../common/auth/auth.types';

type Actor = Pick<CurrentUser, 'id' | 'roles' | 'permissions'>;

/** Re-evaluate assignment for every read, including searches, counts and exports. */
export function customerIds(db: Knex, actor: Actor, write = false) {
  const ids = db('customer_profile as cp').select('cp.id');
  if (actor.roles.includes('super_admin')) return ids;
  if (!actor.permissions.includes('customer.read')) return ids.whereRaw('false');

  const sources = ['contact', 'quote'];
  const linked = (source: string) => db(source + '_request as req')
    .select('req.id').whereRaw('req.customer_id = cp.id');
  const owner = () => db('admin_user').where({id: actor.id, status: 'active'})
    .whereNull('deleted_at').select('logic_user_id');

  ids.where(scope => {
    // A manually created profile belongs to its creator only until a request is linked.
    scope.where(unlinked => {
      unlinked.whereExists(db('audit_log as creation').select('creation.id')
        .where({'creation.entity_type': 'customer_profile', 'creation.action': 'create'})
        .whereRaw('creation.actor_id::text = ? and creation.entity_id::text = cp.id::text', [actor.id])
        .whereNull('creation.deleted_at'));
      for (const source of sources) unlinked.whereNotExists(linked(source));
    });
    for (const source of sources) {
      if (actor.permissions.includes(source + '.read')) {
        scope.orWhereExists(linked(source).whereIn('req.assigned_to', owner()));
      }
    }
  });
  // Shared identity fields also affect other staff's records.
  if (write) {
    for (const source of sources) {
      const other = linked(source);
      if (actor.permissions.includes(source + '.read')) {
        other.where(q => q.whereNull('req.assigned_to').orWhereNotIn('req.assigned_to', owner()));
      }
      ids.whereNotExists(other);
    }
  }
  return ids;
}

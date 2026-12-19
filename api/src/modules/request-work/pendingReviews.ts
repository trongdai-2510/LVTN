import type { Knex } from 'knex';
import type { CurrentUser } from '../../common/auth/auth.types';

// The current revision is the notice. Reading other notifications must never acknowledge it.
export async function pendingReviews(trx: Knex.Transaction, user: CurrentUser) {
  if (user.roles.includes('super_admin') || !user.roles.includes('sales_admin') ||
      !user.permissions.some(code => code === 'quote.read' || code === 'contact.read')) return [];
  const rows = await trx('care_staff_review as r')
    .where('r.staff_id', user.id)
    .whereNull('r.acknowledged_at')
    .whereNotExists(trx('care_staff_review as latest').select('latest.id')
      .whereRaw('latest.staff_id=r.staff_id and latest.month=r.month and latest.revision>r.revision'))
    .orderBy('r.created_at', 'desc')
    .select(trx.raw("to_char(r.month,'YYYY-MM') as month"), 'r.revision', 'r.created_at');
  return rows.map(({month,revision,created_at}) => ({month,revision,created_at}));
}

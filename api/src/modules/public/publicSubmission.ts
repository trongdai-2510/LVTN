import { createHash } from 'node:crypto';
import type { Knex } from 'knex';
import { AppError } from '../../common/errors/app-error';
import { QUOTE_ITEM_TABLE } from '../quote/quote.types';

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record).sort().map((key) => `${JSON.stringify(key)}:${canonical(record[key])}`).join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

type SubmissionFields = Record<string, string | null | Array<{ label: string; value: string }>>;
const quoteColumns = [
  'product_group_id', 'product_variant_id', 'quantity', 'quantity_raw',
  'quantity_unit', 'quantity_state', 'notes', 'public_price_amount_at_request',
] as const;
type SubmissionItem = Record<typeof quoteColumns[number], string | number | null>;

// No schema change or process-local cache: serialize identical submissions
// across API workers in the same transaction as the existing business write.
export async function preventDuplicatePublicSubmission(
  trx: Knex.Transaction,
  table: 'contact_request' | 'quote_request',
  fields: SubmissionFields,
  items?: SubmissionItem[]
): Promise<void> {
  const sortedItems = items?.map(canonical).sort();
  const signature = createHash('sha256').update(canonical({ table, fields, items: sortedItems })).digest('hex');
  await trx.raw('SELECT pg_advisory_xact_lock(hashtextextended(?, 0))', [`public-submission:${signature}`]);
  const query = trx(table).select('id').whereNull('deleted_at')
    .where('created_at', '>=', trx.raw("CURRENT_TIMESTAMP - INTERVAL '60 seconds'"));
  for (const [key, value] of Object.entries(fields)) {
    if (Array.isArray(value)) query.whereRaw('?? = ?::jsonb', [key, JSON.stringify(value)]);
    else query.where(key, value);
  }
  const candidates = await query;
  for (const candidate of candidates) {
    if (sortedItems) {
      const rows = await trx(QUOTE_ITEM_TABLE)
        .where({ quote_request_id: candidate.id })
        .whereNull('deleted_at')
        .select(...quoteColumns);
      if (canonical(rows.map(canonical).sort()) !== canonical(sortedItems)) continue;
    }
    throw new AppError({ code: 'PUBLIC_REQUEST_DUPLICATE', statusCode: 409,
      message: 'Yêu cầu này đã được tiếp nhận. Vui lòng đợi một phút trước khi gửi lại cùng nội dung.' });
  }
}

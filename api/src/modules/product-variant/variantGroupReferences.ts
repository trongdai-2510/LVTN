import type { Knex } from 'knex';

import { AppError } from '../../common/errors/app-error';
import { PRODUCT_HIGHLIGHT_SPEC_TABLE, TECHNICAL_DOCUMENT_TABLE } from '../product-group/product-group.types';
import { PRODUCT_IMAGE_TABLE, QUOTE_ITEM_TABLE } from './product-variant.types';

export async function syncVariantGroupReferences(
  db: Knex.Transaction,
  productVariantId: string,
  productGroupId: string
): Promise<void> {
  // Both the editor and the importer move variants inside a transaction.
  // Never relabel a historical quote or document to match a new parent.
  for (const [table, code, message] of [
    [QUOTE_ITEM_TABLE, 'PRODUCT_VARIANT_MOVE_BLOCKED_BY_QUOTE', 'Biến thể đã có trong báo giá.'],
    [TECHNICAL_DOCUMENT_TABLE, 'PRODUCT_VARIANT_MOVE_BLOCKED_BY_DOCUMENTS', 'Biến thể đã gắn với tài liệu kỹ thuật.'],
  ] as const) {
    const existing = await db(table).where({ product_variant_id: productVariantId })
      .whereNot({ product_group_id: productGroupId }).first('id');
    if (existing) throw new AppError({ code, message, statusCode: 409 });
  }

  for (const table of [PRODUCT_IMAGE_TABLE, PRODUCT_HIGHLIGHT_SPEC_TABLE]) {
    await db(table)
      .where({ product_variant_id: productVariantId })
      .whereNot({ product_group_id: productGroupId })
      .update({ product_group_id: productGroupId });
  }
}

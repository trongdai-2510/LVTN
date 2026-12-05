import type { Knex } from 'knex';
import { createHash } from 'node:crypto';
import { AppError } from '../../common/errors/app-error';
import { authorizeEffectiveActor } from '../../common/permissions/effective-access';
import { hasPrivilegedWorkflowAuthority } from '../../common/workflow/workflow-approval.guard';

export const revisionFields = ['name', 'slug', 'category_id', 'brand_id', 'short_description', 'detailed_description', 'thumbnail_file_id', 'seo_title', 'seo_description', 'seo_og_image_file_id', 'status', 'sort_order'] as const;
export function revisionSnapshot(row: object) {
  const record = row as Record<string, unknown>;
  return Object.fromEntries([...revisionFields, 'review_status', 'publish_status', 'deleted_at'].map((field) => [field, record[field] ?? null]));
}
export function revisionHash(value: object) {
  return createHash('sha256').update(JSON.stringify(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)))).digest('hex');
}
export function revisionDiff(current: object, patch: object) {
  const record = current as Record<string, unknown>;
  const mutation = patch as Record<string, unknown>;
  const canonical = (field: string, value: unknown) => field.endsWith('_id') && typeof value === 'string' ? value.toLowerCase() : value;
  return Object.fromEntries(revisionFields.filter((field) => mutation[field] !== undefined && JSON.stringify(canonical(field, record[field] ?? null)) !== JSON.stringify(canonical(field, mutation[field]))).map((field) => [field, canonical(field, mutation[field])]));
}
export function revisionError(code: string, message: string, statusCode = 409) { return new AppError({ code, message, statusCode }); }
export async function revisionActor(db: Knex.Transaction, id: string, review = false) {
  const actor=await authorizeEffectiveActor(db,id,['product_group.read','product_group.update']);
  if (review && !hasPrivilegedWorkflowAuthority(actor)) {
    throw revisionError('AUTH_FORBIDDEN', review ? 'Chỉ Super Admin được duyệt hoặc từ chối bản sửa.' : 'Bạn không còn quyền sửa sản phẩm.', 403);
  }
  return actor;
}

import type { Knex } from 'knex';
import { createHash } from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import { AppError } from '../../common/errors/app-error';
import { authorizeEffectiveActor } from '../../common/permissions/effective-access';
import { hasPrivilegedWorkflowAuthority } from '../../common/workflow/workflow-approval.guard';
import {readProductSpecifications} from './productSpecifications';

export const revisionFields = ['name', 'slug', 'category_id', 'brand_id', 'short_description', 'detailed_description', 'thumbnail_file_id', 'seo_title', 'seo_description', 'seo_og_image_file_id', 'status', 'sort_order','model_code'] as const;
export function revisionSnapshot(row: object) {
  const record = row as Record<string, unknown>;
  return {...Object.fromEntries([...revisionFields, 'review_status', 'publish_status', 'deleted_at'].filter(field=>field!=='model_code'||record.model_code!=null).map((field) => [field, record[field] ?? null])),...(Object.prototype.hasOwnProperty.call(record,'spec_groups')?{spec_groups:record.spec_groups??[]}: {})};
}
export async function loadMetadataRevisionSource(db:Knex|Knex.Transaction,row:Record<string,unknown>,base:Record<string,unknown>){return revisionSnapshot({...row,...(Object.prototype.hasOwnProperty.call(base,'spec_groups')?{spec_groups:await readProductSpecifications(db,String(row.id))}:{})});}
export function revisionHash(value: object) {
  const canonical=(value:unknown):unknown=>Array.isArray(value)?value.map(canonical):value&&typeof value==='object'?Object.fromEntries(Object.entries(value).sort(([a],[b])=>a.localeCompare(b)).map(([key,item])=>[key,canonical(item)])):value;
  return createHash('sha256').update(JSON.stringify(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key,item])=>[key,canonical(item)]))).digest('hex');
}
export function revisionDiff(current: object, patch: object) {
  const record = current as Record<string, unknown>;
  const mutation = patch as Record<string, unknown>;
  const canonical = (field: string, value: unknown) => field.endsWith('_id') && typeof value === 'string' ? value.toLowerCase() : value;
  return Object.fromEntries([...revisionFields,'spec_groups'].filter((field) => mutation[field] !== undefined && !isDeepStrictEqual(canonical(field, record[field] ?? (field==='spec_groups'?[]:null)),canonical(field, mutation[field]))).map((field) => [field, canonical(field, mutation[field])]));
}
export function revisionError(code: string, message: string, statusCode = 409) { return new AppError({ code, message, statusCode }); }
export async function revisionActor(db: Knex.Transaction, id: string, review = false) {
  const actor=await authorizeEffectiveActor(db,id,['product_group.read','product_group.update']);
  if (review && !hasPrivilegedWorkflowAuthority(actor)) {
    throw revisionError('AUTH_FORBIDDEN', review ? 'Chỉ Super Admin được duyệt hoặc từ chối bản sửa.' : 'Bạn không còn quyền sửa sản phẩm.', 403);
  }
  return actor;
}

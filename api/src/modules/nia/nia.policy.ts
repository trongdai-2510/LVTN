import { Injectable } from '@nestjs/common';
import type { Knex } from 'knex';
import type { CurrentUser } from '../../common/auth/auth.types';
import { assertSingleRole } from '../../common/auth/singleRole';
import { authorizeEffectiveActor } from '../../common/permissions/effective-access';
import { KnexService } from '../../db/knex.service';
import { AuthRepository } from '../auth/auth.repository';
import { aiError } from './ai.config';
import { createHash } from 'node:crypto';

export function requirePermissions(user: CurrentUser | null, permissions: readonly string[]) {
  if (!user || user.status !== 'active' || permissions.some((code) => !user.permissions.includes(code))) {
    throw aiError('AUTH_FORBIDDEN', 'Bạn không còn quyền thực hiện thao tác này.', 403);
  }
}

export function uuid(value: unknown): string {
  if (typeof value !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)) throw aiError('VALIDATION_ERROR', 'ID không hợp lệ.', 400);
  return value.toLowerCase();
}

function canonical(value: unknown): unknown {
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => [key, canonical(item)]));
  return value;
}
export function fingerprint(value: unknown) { return createHash('sha256').update(JSON.stringify(canonical(value))).digest('hex'); }

/** Identity fields from authorized DTOs, never UUIDs merely quoted in free text or raw payloads. */
export function collectRecordIds(value: unknown, ids = new Set<string>()): Set<string> {
  if (Array.isArray(value)) { for (const item of value) collectRecordIds(item, ids); return ids; }
  if (!value || typeof value !== 'object') return ids;
  const untrusted = new Set(['project_context', 'project_requirements', 'metadata', 'specs_json', 'raw_specs', 'raw_row', 'old_value', 'new_value', 'extra_blocks', 'content', 'body_html', 'analysis', 'local_analysis']);
  for (const [key, item] of Object.entries(value)) {
    if (untrusted.has(key)) continue;
    if (key !== 'entity_id' && (key === 'id' || key.endsWith('_id')) && typeof item === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(item)) ids.add(item.toLowerCase());
    if (item && typeof item === 'object') collectRecordIds(item, ids);
  }
  return ids;
}

const routeUuid = '[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}';
const recordPath = new RegExp(`^/(?:media\\?batch_id=${routeUuid}|(?:contacts|quotes|customers|product-groups|product-variants|page-contents|projects|services|import)/${routeUuid}(?:\\?revision=${routeUuid})?)$`, 'i');
/** Minimize before provider access, persistence and evidence rendering. */
export function minimize(value: unknown, depth = 0, redactContacts = true, maxChars = 2500): unknown {
  if (depth > 9) return null;
  if (typeof value === 'string') {
    const safe = value.slice(0, maxChars).replace(/sk-[a-zA-Z0-9_-]{10,}/g, '[secret removed]');
    if (/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(safe)) return safe;
    if (recordPath.test(safe)) return safe;
    return redactContacts ? safe.replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[email]').replace(/\b(?:\+?84|0)[\d .-]{8,13}\b/g, '[phone]') : safe;
  }
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.slice(0, 20).map((item) => minimize(item, depth + 1));
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    return Object.fromEntries(Object.entries(record).filter(([key, item]) => {
      if (/password|secret|token|(?:^|_)sku(?:_|$)|email|phone|ip_address|user_agent|storage|file_path|internal_notes|audit_logs/i.test(key)) return false;
      // Search metadata can expose an internal key under the generic `value` field.
      return !(key === 'search_match' && item && typeof item === 'object' && (item as Record<string, unknown>).field === 'sku');
    }).map(([key, item]) => {
      const manufacturerMatch = record.field === 'model_code' && key === 'value';
      const identity = manufacturerMatch || ['id', 'target_id', 'product_group_id', 'product_variant_id', 'model', 'manufacturer_code', 'model_code', 'product_variant_model_code', 'variant_name'].includes(key);
      return [key, minimize(item, depth + 1, !identity)];
    }));
  }
  return value;
}

@Injectable()
export class NiaPolicy {
  constructor(private readonly connection: KnexService) {}
  async actor(id: string, transaction?: Knex.Transaction): Promise<CurrentUser> {
    if (transaction) return authorizeEffectiveActor(transaction, uuid(id), ['ai.use']);
    const db = transaction ?? this.connection.db;
    const query = db('admin_user').where({ id: uuid(id), status: 'active' }).whereNull('deleted_at').select('id', 'email', 'display_name', 'status');
    const row = await (transaction ? query.forShare() : query).first();
    if (!row) throw aiError('AUTH_FORBIDDEN', 'Tài khoản không còn hoạt động.', 403);
    const access = await new AuthRepository({ db } as KnexService).getUserAccess(id);
    assertSingleRole(access.roles);
    const actor = { ...row, ...access } as CurrentUser;
    requirePermissions(actor, ['ai.use']);
    return actor;
  }
}

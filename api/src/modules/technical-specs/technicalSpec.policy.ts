import type { Knex } from 'knex';
import { AuthRepository } from '../auth/auth.repository';
import { KnexService } from '../../db/knex.service';
import { assertSingleRole } from '../../common/auth/singleRole';
import { specError, specId } from './technicalSpec.repository';
import {authorizeEffectiveActor} from '../../common/permissions/effective-access';

export const technicalReadPermissions = ['product_group.read', 'product_variant.read'] as const;
export async function technicalActor(db: Knex | Knex.Transaction, actorId: string, write = false, approvalPermission?: 'technical_spec.verify' | 'spec_alias.review'):Promise<{id:string;roles:string[];permissions:string[]}> {
  const required = [...technicalReadPermissions, ...(write ? ['product_variant.update'] : []), ...(approvalPermission ? [approvalPermission] : [])];
  if(db.isTransaction)return authorizeEffectiveActor(db as Knex.Transaction,specId(actorId),required);
  const row = await db('admin_user').where({ id: specId(actorId), status: 'active' }).whereNull('deleted_at').first('id', 'status');
  if (!row) throw specError('AUTH_FORBIDDEN', 'Tài khoản không còn hoạt động.', 403);
  const access = await new AuthRepository({ db } as unknown as KnexService).getUserAccess(actorId);
  assertSingleRole(access.roles);
  if (required.some((permission) => !access.permissions.includes(permission))) {
    throw specError('AUTH_FORBIDDEN', approvalPermission ? 'Bạn chưa được cấp quyền xác minh nguồn hoặc duyệt quy tắc tương ứng.' : 'Bạn không có đủ quyền đọc hoặc sửa nguồn thông số.', 403);
  }
  return { id: row.id as string, ...access };
}

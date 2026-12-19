import { SetMetadata } from '@nestjs/common';

import type { Permission } from './permission.types';

export const PERMISSIONS_KEY = 'permissions';
export const SUPER_ADMIN_ONLY_KEY = 'super_admin_only';

export const RequirePermissions = (...permissions: Permission[]) =>
  SetMetadata(PERMISSIONS_KEY, permissions);

export const SuperAdminOnly = () => SetMetadata(SUPER_ADMIN_ONLY_KEY, true);

export const ACCESS_SCOPE_KEY = 'access_scope';
export type AccessScope =
  | {kind: 'personal'}
  | {kind: 'role'; role: 'sales_admin' | 'product_admin'}
  | {kind: 'any'; permissions: string[]}
  | {kind: 'source'; permissions: Record<string, string[]>; ownAccount: boolean};

const scope = (value: AccessScope) => SetMetadata(ACCESS_SCOPE_KEY, value);
export const PersonalAccount = () => scope({kind: 'personal'});
export const RequireRole = (role: 'sales_admin' | 'product_admin') => scope({kind: 'role', role});
export const RequireAnyPermission = (first: string, ...others: string[]) =>
  scope({kind: 'any', permissions: [first, ...others]});
export const RequireSource = (permissions: Record<string, string[]>, ownAccount = false) =>
  scope({kind: 'source', permissions, ownAccount});
export function RequireRequestAccess(action: 'read' | 'update' | 'interaction' | 'claim' = 'read') {
  const codes = (source: string) => [
    source + '.read',
    ...(action === 'interaction' ? [source + '_interaction.create'] : []),
    ...(action === 'update' || action === 'claim' ? [source + '.update_status'] : []),
    ...(action === 'claim' ? [source + '.assign'] : []),
  ];
  return RequireSource({contact: codes('contact'), quote: codes('quote')});
}

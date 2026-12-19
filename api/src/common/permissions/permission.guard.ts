import { CanActivate, ExecutionContext, HttpStatus, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';

import type { CurrentUser } from '../auth/auth.types';
import { AppError } from '../errors/app-error';
import { ErrorCodes } from '../errors/error-codes';
import { ACCESS_SCOPE_KEY, type AccessScope, PERMISSIONS_KEY, SUPER_ADMIN_ONLY_KEY } from './permission.decorator';
import type { Permission } from './permission.types';

type RequestWithUser = Request & {
  user?: CurrentUser;
};

@Injectable()
export class PermissionGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const requiredPermissions =
      this.reflector.getAllAndOverride<Permission[]>(PERMISSIONS_KEY, [
        context.getHandler(),
        context.getClass()
      ]) ?? [];
    const superAdminOnly = this.reflector.getAllAndOverride<boolean>(SUPER_ADMIN_ONLY_KEY, [
      context.getHandler(),
      context.getClass()
    ]) ?? false;

    const scope = this.reflector.getAllAndOverride<AccessScope>(ACCESS_SCOPE_KEY, [
      context.getHandler(), context.getClass()
    ]);

    const request = context.switchToHttp().getRequest<RequestWithUser>();
    if (!request.user) {
      throw new AppError({
        code: ErrorCodes.AUTH_UNAUTHORIZED,
        message: 'Cần đăng nhập.',
        statusCode: HttpStatus.UNAUTHORIZED
      });
    }

    const { roles, permissions, id } = request.user;
    const superAdmin = roles.length === 1 && roles[0] === 'super_admin';
    const declared = superAdminOnly || requiredPermissions.length > 0 || !!scope;
    const permitted = roles.length === 1 && declared && (superAdmin || (
      !superAdminOnly && requiredPermissions.every(code => permissions.includes(code)) &&
      this.inScope(scope, request.params, id, roles[0], permissions)
    ));
    if (!permitted) {
      throw new AppError({
        code: ErrorCodes.PERMISSION_DENIED,
        message: 'Bạn không có quyền thực hiện thao tác này.',
        statusCode: HttpStatus.FORBIDDEN
      });
    }
    return true;
  }

  // Route-level checks precede body parsing. Services still check assignment
  // and current permissions in the transaction which owns the data.
  private inScope(scope: AccessScope | undefined, params: Request['params'], id: string, role: string, permissions: string[]) {
    if (!scope || scope.kind === 'personal') return true;
    if (scope.kind === 'role') return scope.role === role;
    if (scope.kind === 'any') return scope.permissions.some(code => permissions.includes(code));
    const source = params?.source;
    if (scope.ownAccount && source === 'account' && params.id === id) return true;
    if (typeof source !== 'string' || !Object.prototype.hasOwnProperty.call(scope.permissions, source)) return false;
    const required = scope.permissions[source];
    return required.length > 0 && required.every(code => permissions.includes(code));
  }
}

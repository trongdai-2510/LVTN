require('reflect-metadata');

const fs = require('node:fs');
const path = require('node:path');
const { RequestMethod } = require('@nestjs/common');
const { GUARDS_METADATA, METHOD_METADATA, PATH_METADATA } = require('@nestjs/common/constants');
const { Reflector } = require('@nestjs/core');
const knex = require('knex');

const { AuthGuard } = require('../src/common/auth/auth.guard');
const { PermissionGuard } = require('../src/common/permissions/permission.guard');
const { PERMISSIONS_KEY, SUPER_ADMIN_ONLY_KEY, ACCESS_SCOPE_KEY } = require('../src/common/permissions/permission.decorator');
const { isSuperAdminOnlyPermission } = require('../src/common/permissions/permissionPolicy');
const db = knex(require('../knexfile.js').development);

function controllerFiles(directory) {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const filename = path.join(directory, entry.name);
    return entry.isDirectory()
      ? controllerFiles(filename)
      : entry.name.endsWith('.ts') && /@Controller\s*\(/.test(fs.readFileSync(filename, 'utf8')) ? [filename] : [];
  });
}

async function main() {
  const rows = await db('admin_role as role')
    .join('admin_role_permission as grant', 'grant.admin_role_id', 'role.id')
    .join('admin_permission as permission', 'permission.id', 'grant.admin_permission_id')
    .select('role.code as role', 'permission.code as permission')
    .where('role.status', 'active')
    .whereNull('role.deleted_at');
  const activeRoles = await db('admin_role')
    .select('code')
    .where({ status: 'active' })
    .whereNull('deleted_at');
  const roles = new Map(activeRoles.map((role) => [role.code, new Set()]));
  const knownPermissions = new Set(await db('admin_permission').pluck('code'));
  const usedPermissions = new Set();
  const errors = [];
  for (const { role, permission } of rows) {
    roles.get(role).add(permission);
    if (role !== 'super_admin' && isSuperAdminOnlyPermission(permission)) {
      errors.push('Reserved permission ' + permission + ' assigned to ' + role);
    }
  }
  const superAdminPermissions = roles.get('super_admin');
  if (!superAdminPermissions) errors.push('Active Super Admin role is missing');
  else {
    for (const code of knownPermissions) {
      if (!superAdminPermissions.has(code)) errors.push(`Super Admin is missing ${code}`);
    }
  }
  const outcomes = Object.fromEntries(
    [...roles.keys()].sort().map((role) => [role, { allowed: 0, denied: 0 }])
  );
  const reflector = new Reflector();
  const guard = new PermissionGuard(reflector);
  const auth = new AuthGuard(null); // Missing credentials must be rejected before accessing the DB.
  let roleEndpointChecks = 0;
  // Extra capabilities needed to inspect drafts, AI jobs or management settings.
  const extraGetCapabilities = new Map([
    ['song-thanh/nia', ['ai.use']],
    ['song-thanh/media-batches', ['ai.use']],
    ['song-thanh/operations', ['operations.manage_rules']],
    ['song-thanh/product-groups', ['product_group.update']],
    ['song-thanh/variant-attribute-bulk', ['product_variant.update']],
    ['song-thanh/followup/:source/:id', ['contact.update_status', 'quote.update_status']]
  ]);
  const personalRoutes = new Set([
    'GET operations/notifications', 'PUT operations/notifications/:id', 'POST operations/notifications/read-all',
    'GET operations/preferences', 'PUT operations/preferences', 'GET operations/stream'
  ]);
  // These are conditional checks at service level, not prerequisites for opening the entire page.
  const conditional = {
    'selection_profile.publish': ['product-selection/selectionConfig.service.ts', "'selection_profile.publish'"],
    'contact_interaction.read': ['request-work/requestWork.service.ts', '${source}_interaction.read'],
    'quote_interaction.read': ['request-work/requestWork.service.ts', '${source}_interaction.read']
  };
  for (const [code, [file, expression]] of Object.entries(conditional)) {
    const source = fs.readFileSync(path.join(__dirname, '../src/modules', file), 'utf8');
    if (!source.includes(expression) || !knownPermissions.has(code)) errors.push('Missing conditional check: ' + code);
    else usedPermissions.add(code);
  }
  let endpointCount = 0;
  let unauthenticatedDenied = 0;

  for (const filename of controllerFiles(path.resolve(__dirname, '../src/modules'))) {
    for (const Controller of Object.values(require(filename))) {
      if (typeof Controller !== 'function' || !Reflect.hasMetadata(PATH_METADATA, Controller)) continue;
      const prefix = String(Reflect.getMetadata(PATH_METADATA, Controller) ?? '');
      if (prefix !== 'song-thanh' && !prefix.startsWith('song-thanh/')) continue;
      for (const name of Object.getOwnPropertyNames(Controller.prototype)) {
        const handler = Controller.prototype[name];
        const methodId = Reflect.getMetadata(METHOD_METADATA, handler);
        if (methodId === undefined) continue;
        endpointCount += 1;
        const method = RequestMethod[methodId];
        const route = `${method} /${prefix}/${Reflect.getMetadata(PATH_METADATA, handler) ?? ''}`.replace(/\/+$/, '');
        const guards = [Controller, handler].flatMap(target => Reflect.getMetadata(GUARDS_METADATA, target) ?? []);
        if (!guards.includes(AuthGuard) || !guards.includes(PermissionGuard) || guards.indexOf(AuthGuard) > guards.indexOf(PermissionGuard)) {
          errors.push(`Missing or misordered guards on ${route}`);
        }
        const lookup = key => reflector.getAllAndOverride(key, [handler, Controller]);
        const required = lookup(PERMISSIONS_KEY) ?? [];
        const superAdminOnly = lookup(SUPER_ADMIN_ONLY_KEY) ?? false;
        const scope = lookup(ACCESS_SCOPE_KEY);
        if (scope?.kind === 'personal' && !personalRoutes.has(route.replace('/song-thanh/', ''))) {
          errors.push('Unexpected personal action on ' + route);
        }
        const sources = scope?.kind === 'source' ? Object.keys(scope.permissions) : [undefined];
        if (!sources.length) errors.push('Empty source policy on ' + route);
        if ((prefix === 'song-thanh/operations/mail' || route === 'POST /song-thanh/sales-settings' || route === 'DELETE /song-thanh/customers/:id/permanent') && !superAdminOnly) {
          errors.push('Expected Super Admin on ' + route);
        }
        if ((prefix === 'song-thanh/admin-users' || prefix === 'song-thanh/admin-roles') &&
            method !== 'GET' && !superAdminOnly) {
          errors.push(`Missing Super Admin boundary on ${route}`);
        }
        if (required.some((code) => isSuperAdminOnlyPermission(code)) && !superAdminOnly) {
          errors.push(`Reserved action without Super Admin boundary on ${route}`);
        }
        if (!required.length && !superAdminOnly && !scope) errors.push('No permission on ' + route);
        const any = scope?.kind === 'any' ? scope.permissions : [];
        const contextFor = (role, permissions, source) => ({
          getHandler: () => handler,
          getClass: () => Controller,
          switchToHttp: () => ({ getRequest: () => ({
            headers: {}, params: { source, id: 'another-user' },
            user: permissions ? { id: 'current-user', roles: [role], permissions: [...permissions] } : undefined
          }) })
        });
        try {
          if (guards.includes(AuthGuard)) await auth.canActivate(contextFor(null, null));
          errors.push('Missing authentication on ' + route);
        } catch (error) {
          if (error.statusCode === 401) unauthenticatedDenied += 1;
          else errors.push('Unexpected anonymous result on ' + route);
        }

        for (const source of sources) {
          const all = [...required, ...(source ? scope.permissions[source] : [])];
          const codes = [...all, ...any];
          for (const code of codes) {
            usedPermissions.add(code);
            if (!knownPermissions.has(code)) errors.push(`Unknown permission ${code} on ${route}`);
          }
          if (method === 'GET') {
            for (const code of codes) {
              if (!code.endsWith('.read') && !extraGetCapabilities.get(prefix)?.includes(code)) {
                errors.push('Unexpected GET capability ' + code + ' on ' + route);
              }
            }
          }
          // Read permissions may be prerequisites for a write. A read alone must never authorize one.
          // The selection preview evaluates draft answers in the request body without saving them.
          const preview = route === 'POST /song-thanh/selection/categories/:id/preview';
          if (preview && !['product_category.read','selection_profile.read'].every(code => all.includes(code))) {
            errors.push('Missing preview prerequisites on ' + route);
          }
          const writes = method !== 'GET' && !preview;
          if (writes && !superAdminOnly && !['personal', 'role'].includes(scope?.kind) &&
              !all.some(code => !code.endsWith('.read')) && !(any.length && any.every(code => !code.endsWith('.read')))) {
            errors.push('Write with only read permissions on ' + route);
          }
          for (const [role, permissions] of roles) {
            roleEndpointChecks++;
            const expected = role === 'super_admin' || (!superAdminOnly &&
              (scope?.kind !== 'role' || role === scope.role) &&
              all.every(code => permissions.has(code)) && (!any.length || any.some(code => permissions.has(code))));
            let actual = false;
            try {
              actual = guard.canActivate(contextFor(role, permissions, source));
            } catch (error) {
              if (error.statusCode !== 403) errors.push(`${role} ${route}: ${error.statusCode}`);
            }
            if (actual !== expected) errors.push(`${role} ${route}: expected ${expected}, got ${actual}`);
            if (role === 'viewer' && actual && writes && scope?.kind !== 'personal') {
              errors.push('Viewer can change business data on ' + route);
            }
            outcomes[role][actual ? 'allowed' : 'denied']++;
          }
        }
      }
    }
  }

  for (const code of knownPermissions) {
    if (!usedPermissions.has(code)) errors.push(`Unused permission: ${code}`);
  }
  const multipleRoles = await db('admin_user_role')
    .select('admin_user_id').count('* as count')
    .groupBy('admin_user_id').havingRaw('count(*) > 1');
  if (multipleRoles.length) errors.push(`${multipleRoles.length} accounts have multiple roles`);
  const singleRoleConstraint = await db('pg_constraint')
    .where({ conname: 'uq_admin_user_role_single_role', contype: 'u' })
    .whereRaw("conrelid = 'admin_user_role'::regclass")
    .first('oid');
  if (!singleRoleConstraint) errors.push('Database does not enforce one role per account');

  console.log(JSON.stringify({
    endpoints: endpointCount,
    roleEndpointChecks,
    unauthenticatedDenied,
    permissionCodes: knownPermissions.size,
    roles: outcomes,
    errors
  }, null, 2));
  if (errors.length) process.exitCode = 1;
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
}).finally(() => db.destroy());

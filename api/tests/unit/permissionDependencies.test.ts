import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import {SEEDED_ROLES,SEEDED_PERMISSION_CODES} from '../../src/modules/admin-permission/permission-seed';
import {buildPermissionGroups} from '../../src/modules/admin-permission/permission-catalog';

import {
  findMissingPermissionDependencies,
  getRequiredReadPermissionCodes
} from '../../src/modules/admin-permission/permissionDependencies';

const permissionCodes = [
  'menu.read',
  'menu_item.create',
  'news_category.read',
  'news_category.update',
  'service.read',
  'service_product_group.update',
  'admin_role.read',
  'admin_role.manage_permissions'
];

test('permission dependency uses the most specific read permission when available', () => {
  assert.deepEqual(
    getRequiredReadPermissionCodes('news_category.update', permissionCodes),
    ['news_category.read']
  );
  assert.deepEqual(
    getRequiredReadPermissionCodes('admin_role.manage_permissions', permissionCodes),
    ['admin_role.read']
  );
});

test('permission dependency falls back to the parent module read permission', () => {
  assert.deepEqual(
    getRequiredReadPermissionCodes('menu_item.create', permissionCodes),
    ['menu.read']
  );
  assert.deepEqual(
    getRequiredReadPermissionCodes('service_product_group.update', permissionCodes),
    ['service.read']
  );
});

test('permission matrix reports actions that cannot be used because read access is missing', () => {
  assert.deepEqual(
    findMissingPermissionDependencies(
      ['menu_item.create', 'admin_role.manage_permissions'],
      permissionCodes
    ),
    [
      { permission_code: 'menu_item.create', missing_permission_code: 'menu.read' },
      {
        permission_code: 'admin_role.manage_permissions',
        missing_permission_code: 'admin_role.read'
      }
    ]
  );
});

test('technical approvals need both source visibility and variant editing capability', () => {
  const available = ['technical_spec.verify', 'spec_alias.review', 'product_group.read', 'product_variant.read', 'product_variant.update'];
  for (const code of ['technical_spec.verify', 'spec_alias.review']) assert.deepEqual(getRequiredReadPermissionCodes(code, available), ['product_group.read', 'product_variant.read', 'product_variant.update']);
});

test('selection capabilities require category visibility and publication also requires review, without category editing',()=>{
  const available=['product_category.read','product_category.update','selection_profile.read','selection_profile.update','selection_profile.review','selection_profile.publish'];
  assert.deepEqual(getRequiredReadPermissionCodes('selection_profile.read',available),['product_category.read']);
  for(const code of ['selection_profile.update','selection_profile.review'])assert.deepEqual(getRequiredReadPermissionCodes(code,available),['product_category.read','selection_profile.read']);
  assert.deepEqual(getRequiredReadPermissionCodes('selection_profile.publish',available),['product_category.read','selection_profile.read','selection_profile.review']);
  assert.deepEqual(findMissingPermissionDependencies(['product_category.read','selection_profile.read','selection_profile.publish'],available),[{permission_code:'selection_profile.publish',missing_permission_code:'selection_profile.review'}]);
});

test('selection approvals are visible in the category permission matrix but are never granted to ordinary seeded roles',()=>{
  const codes=['selection_profile.read','selection_profile.update','selection_profile.review','selection_profile.publish'];
  const seeded:readonly string[]=SEEDED_PERMISSION_CODES;for(const code of codes)assert.ok(seeded.includes(code));
  for(const role of SEEDED_ROLES)if('permission_codes'in role){const grants:readonly string[]=role.permission_codes;assert.equal(grants.includes('selection_profile.review'),false);assert.equal(grants.includes('selection_profile.publish'),false);}
  const product=SEEDED_ROLES.find(role=>role.code==='product_admin')!;assert.ok('permission_codes'in product&&product.permission_codes.includes('selection_profile.update'));
  const groups=buildPermissionGroups([...codes,'product_category.read'].map(code=>({code,description:null})),['selection_profile.read']);
  assert.equal(groups.length,1);assert.equal(groups[0].module_key,'product_category');assert.equal(groups[0].permissions.filter(permission=>codes.includes(permission.code)).length,4);
  const published=groups[0].permissions.find(permission=>permission.code==='selection_profile.publish')!;assert.ok(published.action_label.includes('cấu hình hỗ trợ lựa chọn'));assert.ok(published.required_permission_codes.includes('selection_profile.review'));
});

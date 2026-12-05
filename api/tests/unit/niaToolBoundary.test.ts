import 'reflect-metadata';
import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import type { CurrentUser } from '../../src/common/auth/auth.types';
import type { KnexService } from '../../src/db/knex.service';
import { NiaActions } from '../../src/modules/nia/nia.actions';
import type { NiaPolicy } from '../../src/modules/nia/nia.policy';
import { NiaTools } from '../../src/modules/nia/nia.tools';

// Independent public tool contract. Each case verifies a different capability
// boundary; business services and PostgreSQL correctness are tested separately
// in integration/nia.test.ts and the browser suite, never inferred from stubs.
const contract: Array<[string, string[]]> = [
  ['product_search', ['product_group.read']], ['product_detail', ['product_group.read']],
  ['product_revisions', ['product_group.read']],
  ['variant_list', ['product_variant.read']], ['variant_specs', ['product_variant.read']],
  ['variant_technical_facts', ['product_group.read', 'product_variant.read']],
  ['variant_prepare_update', ['product_variant.read', 'product_variant.update']],
  ['contact_search', ['contact.read']], ['contact_detail', ['contact.read']],
  ['quote_search', ['quote.read']], ['quote_items', ['quote.read']],
  ['contact_request_metrics',['contact.read']],['quote_request_metrics',['quote.read']],
  ['operations_metrics',['contact.read']],
  ['product_metrics',['product_group.read']],
  ['customer_search', ['customer.read']], ['customer_profile', ['customer.read']],
  ['customer_contacts', ['customer.read', 'contact.read']], ['customer_quotes', ['customer.read', 'quote.read']],
  ['import_list', ['import.read']], ['import_preview', ['import.read']], ['import_conflicts', ['import.read']],
  ['import_readiness', ['import.read']], ['import_apply_preview', ['import.read']],
  ['file_list', ['file.read']], ['file_metadata', ['file.read']],
  ['media_batches', ['file.read', 'product_group.read', 'product_variant.read']],
  ['media_batch', ['file.read', 'product_group.read', 'product_variant.read']],
  ['media_prepare_analysis', ['file.read', 'product_group.read', 'product_variant.read']],
  ['content_get_draft', ['page_content.read']], ['knowledge_search', ['page_content.read']],
  ['project_search', ['project.read']], ['service_search', ['service.read']],
  ['dashboard_metrics', ['dashboard.read']], ['audit_search', ['audit_log.read']], ['audit_detail', ['audit_log.read']],
  ['prepare_action', ['quote.read', 'quote.update_status']]
];
const all = [...new Set(['ai.use', ...contract.flatMap(([, permissions]) => permissions)])];
const id = '91000000-0000-4000-8000-000000000001';
function argsFor(name: string): Record<string, unknown> {
  if(name==='product_metrics')return{from:null,to:null,product_group_id:null};
  if(name==='operations_metrics')return{source:'contact',deleted_scope:'active'};
  if(['contact_request_metrics','quote_request_metrics'].includes(name))return{from:null,to:null};
  return name === 'prepare_action' ? { resource: 'quote', target_id: id, operation: 'status', value: 'done' }
    : name === 'media_prepare_analysis' ? { batch_id: id, item_id: id }
    : name === 'variant_prepare_update' ? { variant_id:id,attribute_name:'Công suất',attribute_value:'150 W',add_if_missing:false } : { q: null, id, limit: 5 };
}
function harness(permissions: string[], status: CurrentUser['status'] = 'active') {
  let businessReads = 0;
  let databaseReads = 0;
  const actor: CurrentUser = { id, email: '', display_name: 'Boundary fixture', roles: ['custom_dynamic_role'], status, permissions };
  const policy = { actor: async () => actor } as unknown as NiaPolicy;
  const forbiddenDatabase = Object.assign(() => { databaseReads++; throw new Error('DATABASE_ACCESSED_BEFORE_VALIDATION'); }, {
    transaction: async (callback: (trx: unknown) => unknown) => callback(forbiddenDatabase)
  });
  const connection = { db: forbiddenDatabase } as unknown as KnexService;
  const business = new Proxy({}, { get: () => () => { businessReads++; throw new Error('BUSINESS_ACCESSED_BEFORE_VALIDATION'); } });
  const tools = Reflect.construct(NiaTools, [policy, new NiaActions(connection, policy), ...Array(16).fill(business)]) as NiaTools;
  return { actor, tools, assertUntouched: () => { assert.equal(businessReads, 0); assert.equal(databaseReads, 0); } };
}

test('every registered NIA business tool is covered by an explicit permission contract', () => {
  const setup = harness(all);
  assert.deepEqual(setup.tools.catalog(setup.actor).map((tool) => tool.name).sort(), [...contract.map(([name]) => name), 'navigation_find', 'permission_explain'].sort());
});

for (const [name] of contract) {
  const profiles = [
    { label: 'business permissions without ai.use', permissions: all.filter((code) => code !== 'ai.use'), status: 'active' as const },
    { label: 'ai.use without business permissions', permissions: ['ai.use'], status: 'active' as const },
    { label: 'ai.use plus an unrelated module', permissions: ['ai.use', 'brand.read'], status: 'active' as const },
    { label: 'locked custom role with previously sufficient permissions', permissions: all, status: 'locked' as const }
  ];
  for (const profile of profiles) {
    test(`${name}: rejects ${profile.label} before any business/database access`, async () => {
      const setup = harness(profile.permissions, profile.status);
      await assert.rejects(setup.tools.execute(name, argsFor(name), id, id), { code: 'AUTH_FORBIDDEN' });
      setup.assertUntouched();
    });
  }
  const invalidInputs = [
    { label: 'unregistered SQL input', args: { ...argsFor(name), sql: 'DROP TABLE quote_request' } },
    { label: 'out-of-contract limit', args: { ...argsFor(name), limit: 0 } },
    { label: 'invalid target identity', args: { ...argsFor(name), ...(name === 'prepare_action' ? { target_id: 'not-a-uuid' } : name === 'media_prepare_analysis' ? { item_id: 'not-a-uuid' } : name === 'variant_prepare_update' ? {variant_id:'not-a-uuid'} : { id: 'not-a-uuid' }) } }
  ];
  for (const input of invalidInputs) {
    test(`${name}: rejects ${input.label} before any business/database access`, async () => {
      const setup = harness(all);
      await assert.rejects(setup.tools.execute(name, input.args, id, id), { code: 'VALIDATION_ERROR' });
      setup.assertUntouched();
    });
  }
}
for (const name of ['execute_sql', 'shell', 'fetch_url', 'grant_permission', 'publish', 'delete_permanent']) {
  test(`provider cannot invoke unregistered capability ${name}`, async () => {
    const setup = harness(all);
    await assert.rejects(setup.tools.execute(name, {}, id, id), { code: 'NIA_TOOL_UNKNOWN' });
    setup.assertUntouched();
  });
}

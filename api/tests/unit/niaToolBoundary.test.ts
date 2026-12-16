import 'reflect-metadata';
import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import type { CurrentUser } from '../../src/common/auth/auth.types';
import type { KnexService } from '../../src/db/knex.service';
import { NiaActions } from '../../src/modules/nia/nia.actions';
import type { NiaPolicy } from '../../src/modules/nia/nia.policy';
import { catalogSearchResult, requestSearchResult, NiaTools } from '../../src/modules/nia/nia.tools';

// Independent public tool contract. Each case verifies a different capability
// boundary; business services and PostgreSQL correctness are tested separately
// in integration/nia.test.ts and the browser suite, never inferred from stubs.
const contract: Array<[string, string[]]> = [
  ['operations_work',['contact.read']],
  ['operations_work_detail',['contact.read']],
  ['import_pending_groups',['import.read']],['import_pending_variants',['import.read']],
  ['import_field_preview',['import.read','product_group.read','product_variant.read']],
  ['import_prepare_conflict',['import.read','import.conflict_resolve']],
  ['import_prepare_apply',['import.read','import.review','import.apply','product_group.read','product_variant.read']],
  ['media_prepare_link',['file.read','product_group.read','product_variant.read','product_group.update']],
  ['media_apply_matches',['file.read','product_group.read','product_variant.read','product_group.update']],
  ['product_search', ['product_group.read']], ['product_detail', ['product_group.read']],
  ['product_revisions', ['product_group.read']],
  ['variant_list', ['product_variant.read']], ['variant_specs', ['product_variant.read']],
  ['variant_technical_facts', ['product_group.read', 'product_variant.read']],
  ['variant_prepare_update', ['product_variant.read', 'product_variant.update']],
  ['contact_search', ['contact.read']], ['contact_detail', ['contact.read']],
  ['quote_search', ['quote.read']], ['quote_items', ['quote.read']],
  ['contact_request_metrics',['contact.read']],['quote_request_metrics',['quote.read']],
  ['operations_metrics',['contact.read']], ['operations_overview',['contact.read']],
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
  ['project_search', ['project.read']], ['project_detail', ['project.read']], ['service_search', ['service.read']], ['service_detail', ['service.read']],
  ['dashboard_metrics', ['dashboard.read']], ['audit_search', ['audit_log.read']], ['audit_detail', ['audit_log.read']],
  ['prepare_action', ['quote.read', 'quote.update_status']]
];
const all = [...new Set(['ai.use', ...contract.flatMap(([, permissions]) => permissions)])];
const id = '91000000-0000-4000-8000-000000000001';
function argsFor(name: string): Record<string, unknown> {
  if(name==='action_apply')return{id,request_quote:'Làm giúp tôi'};
  if(name==='media_apply_matches')return{batch_id:id,request_quote:'Làm giúp tôi'};
  if(name==='operations_work')return{view:'mine',page:1};
  if(name==='operations_work_detail')return{id,q:'contact'};
  if(name==='import_prepare_conflict')return{conflict_id:id,decision:'keep_existing',note:'QA'};
  if(name==='import_prepare_apply')return{batch_id:id,preview_id:id,expected_version:1,selected_keys:[]};
  if(name==='media_prepare_link')return{item_id:id,batch_id:id,product_group_id:id,product_variant_id:null,kind:'image'};
  if(name==='operations_overview')return{};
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
  assert.deepEqual(setup.tools.catalog(setup.actor).map((tool) => tool.name).sort(), [...contract.map(([name]) => name), 'action_apply','navigation_find', 'permission_explain'].sort());
});

test('search tools ask for keywords without encouraging invented record IDs', () => {
  const setup = harness(all);
  const catalog = setup.tools.catalog(setup.actor);
  for (const name of ['product_search', 'contact_search', 'quote_search', 'customer_search']) {
    const schema = catalog.find((tool) => tool.name === name)!.parameters as { properties: Record<string, unknown>; required: string[] };
    assert.deepEqual(Object.keys(schema.properties).sort(), ['limit', 'q']);
    assert.deepEqual(schema.required, ['q', 'limit']);
  }
  const detail = catalog.find((tool) => tool.name === 'product_detail')!.parameters as { properties: Record<string, unknown> };
  assert.ok(detail.properties.id);
  setup.assertUntouched();
});

test('page writes require their live workflow and page permissions, never the read-tool shortcut',async()=>{
  const setup=harness([...all,'page_content.create','page_content.update']);
  for(const name of ['content_create_draft','content_save']){
    assert.ok(setup.tools.catalog(setup.actor).some(tool=>tool.name===name));
    await assert.rejects(setup.tools.execute(name,{},id,id),{code:'NIA_ACTION_INVALID'});
  }
  setup.actor.permissions=all;
  assert.ok(!setup.tools.catalog(setup.actor).some(tool=>tool.name==='content_save'));
  await assert.rejects(setup.tools.execute('content_save',{},id,id),{code:'AUTH_FORBIDDEN'});
  setup.assertUntouched();
});

test('resolving old changes is available only to Super Admin and cannot run as a direct tool read',async()=>{
  const setup=harness(all);
  assert.ok(!setup.tools.catalog(setup.actor).some(tool=>tool.name==='product_revision_resolve'));
  setup.actor.roles=['super_admin'];
  const tool=setup.tools.catalog(setup.actor).find(tool=>tool.name==='product_revision_resolve');assert.ok(tool);
  const schema=tool.parameters as {properties:{decision:{enum:string[]}}};assert.deepEqual(schema.properties.decision.enum,['apply']);
  await assert.rejects(setup.tools.execute('product_revision_resolve',{product_group_id:id,revision_id:id,decision:'apply',expected_fingerprint:'a'.repeat(64),request_quote:'Làm giúp tôi'},id,id),{code:'NIA_ACTION_INVALID'});
  setup.assertUntouched();
});

test('priority evidence stays scoped and its fingerprint ignores volatile read time',async()=>{
  const setup=harness(all);
  let reads=0;
  Reflect.set(setup.tools,'operations',{overview:async()=>{reads++;return{counts:{mine:2,available:0,blocked:1,due:0,open:2},capabilities:['contact'],as_of:new Date(reads*1000).toISOString(),attention:[{source_record_id:id,source_module:'contact',title:'Yêu cầu cần tư vấn',route:`/contacts/${id}`,blocker_reason:'Cần phân công lại',due_at:null,private_payload:'must not leave the service'}]};}});
  const first=await setup.tools.execute('operations_overview',{},id);
  const second=await setup.tools.execute('operations_overview',{},id);
  assert.equal(reads,2);
  assert.equal(first.fingerprint,second.fingerprint);
  assert.deepEqual(first.required_permissions,['ai.use','contact.read']);
  const data=first.data as {items:Array<{id:string;path:string}>};
  assert.equal(data.items[0].id,id);
  assert.equal(data.items[0].path,`/contacts/${id}`);
  assert.equal(JSON.stringify(data).includes('private_payload'),false);
  assert.equal(JSON.stringify(data).includes('as_of'),false);
});

test('invalid overview filters cannot trigger a work read',async()=>{
  const setup=harness(all);
  await assert.rejects(setup.tools.execute('operations_overview',{source:'quote'},id),{code:'VALIDATION_ERROR'});
  setup.assertUntouched();
});

test('catalog searches preserve exact identities without sending descriptions or every attribute', () => {
  const result = catalogSearchResult({ items: [{ id, name: 'Ổ cắm máy tính', model_code: '0007Aa', product_group_id: id, search_match: { field: 'model_code', value: '0007Aa' }, detailed_description: 'Long text'.repeat(5000), attributes: Array(20).fill({ attribute_value: 'not requested' }), sku: 'internal' }], pagination: { total: 1 } }) as { items: Record<string, unknown>[]; pagination: { total: number } };
  assert.equal(result.items[0].model_code, '0007Aa');
  assert.equal(result.items[0].id, id);
  assert.deepEqual(result.items[0].search_match, { field: 'model_code', value: '0007Aa' });
  assert.equal(result.pagination.total, 1);
  assert.equal(result.items[0].detailed_description, undefined);
  assert.equal(result.items[0].attributes, undefined);
  assert.equal(result.items[0].sku, undefined);
  assert.ok(JSON.stringify(result).length < 500);
});

test('CRM discovery sends identities and statuses without unrequested customer messages or contact details',()=>{
  const data=requestSearchResult({items:[{id,full_name:'QA customer',status:'new',message:'Private request content',email:'private@example.invalid',phone:'0901234567',internal_notes:['private']}],pagination:{total:1}}) as {items:Record<string,unknown>[]};
  assert.deepEqual(data.items,[{id,full_name:'QA customer',status:'new'}]);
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

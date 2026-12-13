// Additive local schema activation, only after the isolated QA suite has passed.
// Never rolls back, restores, seeds, changes AI flags or invokes a model.
import {niaSourceDigest} from './nia-source-digest.mjs';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const workspace = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const require = createRequire(join(workspace, 'api/package.json'));
const local = require('dotenv').parse(readFileSync(join(workspace, 'api/.env')));
const reportDir = join(workspace, 'tmp/nia-qa');
const qa = JSON.parse(readFileSync(join(reportDir, 'summary.json'), 'utf8'));
const state = JSON.parse(readFileSync(join(reportDir, 'state.json'), 'utf8'));
assert.equal(qa.passed, true, 'Complete the QA suite first');
const agentUpgrade=process.argv.includes('--agent-upgrade');
if(agentUpgrade) {
  assert.equal(qa.validation_mode,'focused_agent');assert.equal(qa.e2e_scope,'nia_agent');
  assert.deepEqual(qa.e2e_specs,['nia.spec.ts','mediaAssistant.spec.ts','variantBulkAttributes.spec.ts']);
  assert.equal(qa.admin_runtime,'production');assert.equal(qa.frontend_runtime,'production');
  for(const label of ['migration','migration-rehearsal','api-build','nia-agent-unit','nia-agent-integration','nia-new-business-integration','nia-business-regression','admin-production-build','frontend-production-build','frontend-unit','playwright-e2e','product-identity-preservation'])assert.ok(qa.stages.some(stage=>stage.label===label&&stage.passed),`Missing passed NIA stage: ${label}`);
} else {
assert.equal(qa.e2e_scope, 'all', 'A focused browser spec cannot authorize local migrations');
assert.equal(qa.validation_mode,'complete_stages','UI-only verification cannot authorize local migrations');
assert.equal(qa.admin_runtime,'production');assert.equal(qa.frontend_runtime,'production');
assert.ok(qa.stages.some(stage=>stage.label==='import-operations-integration'&&stage.passed),'Import events and history must pass PostgreSQL integration');
assert.ok(qa.stages.some(stage=>stage.label==='operations-overview-integration'&&stage.passed),'Dashboard priority must pass PostgreSQL integration');
assert.ok(qa.stages.some(stage=>stage.label==='media-operations-integration'&&stage.passed),'Media events must pass PostgreSQL integration');
assert.ok(qa.stages.some(stage=>stage.label==='content-operations-integration'&&stage.passed),'Content events must pass PostgreSQL integration');
assert.ok(qa.stages.some(stage=>stage.label==='editorial-operations-integration'&&stage.passed),'Project/service events must pass PostgreSQL integration');
assert.ok(qa.stages.some(stage=>stage.label==='account-security-integration'&&stage.passed),'Mandatory account security and concurrent authorization must pass PostgreSQL integration');
for (const label of ['nia-new-business-integration','migration-rehearsal', 'api-build', 'api-all-unit', 'postgres-integration', 'product-revisions-integration', 'technical-specs-unit', 'technical-specs-integration', 'request-work-unit', 'request-work-integration', 'customer-permissions-integration', 'customer-source-paging-integration', 'customer-matching-integration', 'public-submission-integration', 'operations-unit', 'operations-integration', 'operations-sla-integration', 'comparison-unit', 'comparison-integration', 'frontend-unit', 'admin-production-build', 'frontend-production-build', 'playwright-e2e']) {
  assert.ok(qa.stages.some((stage) => stage.label === label && stage.passed), `Missing passed QA stage: ${label}`);
}
for (const label of ['product-child-revision-core-unit','product-child-revision-core-integration','product-child-services-integration','product-gallery-revision-integration','media-product-revision-integration','product-child-operations-integration','customer-mutations-integration','variant-bulk-attributes-integration','import-preservation-integration','import-field-revision-integration','request-reporting-integration','selection-config-integration','selection-access-integration','selection-preview-restore-integration','selection-engine-integration','selection-category-coverage']) {
  assert.ok(qa.stages.some((stage) => stage.label === label && stage.passed), `Missing passed QA stage: ${label}`);
}
}
assert.equal(qa.source?.sha256,niaSourceDigest(workspace).sha256,'Sources changed after acceptance');
assert.equal(qa.network.blocked_external_requests, 0);
assert.equal(qa.ai_provider,'openai_with_test_http_transport');
assert.equal(local.DATABASE_NAME, state.source);
assert.equal(local.DATABASE_NAME, 'song_thanh_cms', 'This helper only targets the known local workspace database');
assert.ok(['127.0.0.1', 'localhost', '::1'].includes(local.DATABASE_HOST), 'Local database only');
assert.notEqual(local.NODE_ENV, 'production');
assert.equal(local.AI_PROVIDER ?? 'openai', 'openai');
const db = require('knex')({ client: 'pg', connection: { host: local.DATABASE_HOST, port: Number(local.DATABASE_PORT || 5432), database: local.DATABASE_NAME, user: local.DATABASE_USER, password: local.DATABASE_PASSWORD } });
const names = agentUpgrade?['202612110001_niaAgent.js']:['202611200001_nia.js', '202611200002_mediaAiQueue.js', '202611200003_niaActionWorkflow.js', '202611200004_mediaProviderSnapshot.js', '202611200005_mediaAnalysisTrace.js', '202611210001_productGroupRevision.js', '202611210002_canonicalSpecs.js', '202611210003_requestWork.js', '202611220001_operations.js', '202611220002_slaScan.js', '202611220003_customerMatching.js', '202611280001_variantAttributeBulk.js', '202611300001_importFieldPreview.js', '202612010001_selectionCategoryConfig.js', '202612020001_selectionPermissions.js', '202612020002_selectionRestore.js','202612030001_importFailureNotifications.js','202612030002_mediaOperations.js','202612030003_contentOperations.js','202612030004_editorialOperations.js','202612040001_editorialWriteVersions.js','202612050001_accountSecurityEvents.js','202612110001_niaAgent.js'];
const migrations = { directory: join(workspace, 'api/migrations') };
async function snapshot() {
  const counts = {};
  for (const table of ['contact_request', 'quote_request', 'quote_item', 'customer_profile', 'product_group', 'product_variant', 'file_metadata', 'media_intake_item', 'nia_conversation', 'nia_workflow', 'nia_tool_execution', 'nia_action_proposal']) {
    counts[table] = Number((await db(table).count('* as total').first()).total);
  }
  counts.legacy_analysis_hash = (await db.raw("select md5(string_agg(id::text || coalesce(local_analysis::text, ''), ',' order by id)) as hash from media_intake_item")).rows[0].hash;
  for (const table of ['variant_attribute', 'variant_spec', 'product_spec']) counts[`${table}_hash`] = (await db.raw('select md5(string_agg(row_to_json(raw)::text, chr(10) order by raw.id)) as hash from ?? as raw', [table])).rows[0].hash;
  return counts;
}
try {
  assert.equal((await db.raw('select current_database() as name')).rows[0].name, local.DATABASE_NAME);
  const [, pending] = await db.migrate.list(migrations);
  assert.ok(pending.every((entry) => names.includes(entry.file)), 'Unrelated pending migrations require separate review');
  if (!pending.length) { console.log('NIA local schema is already current. No changes made.'); }
  else {
    mkdirSync(reportDir, { recursive: true });
    const backup = join(reportDir, `local-before-nia-${Date.now()}.dump`);
    const saved = spawnSync('C:/Program Files/PostgreSQL/18_new/bin/pg_dump.exe', ['--host', local.DATABASE_HOST, '--port', String(local.DATABASE_PORT || 5432), '--username', local.DATABASE_USER, '--format=custom', '--file', backup, local.DATABASE_NAME], {
      env: { ...process.env, PGPASSWORD: local.DATABASE_PASSWORD }, windowsHide: true, stdio: 'ignore'
    });
    assert.equal(saved.status, 0, 'Backup failed; no migration attempted');
    const before = await snapshot();
    const [, applied] = await db.migrate.latest(migrations);
    const after = await snapshot();
    assert.deepEqual(after, before, 'Business data changed during migration; inspect report before further work');
    writeFileSync(join(reportDir, 'local-migration.json'), JSON.stringify({ database: local.DATABASE_NAME, applied, backup, before, after, preserved: true, live_requests_enabled: false, timestamp: new Date().toISOString() }, null, 2));
    console.log(`PASS local additive migration: ${applied.length} migrations; business counts and legacy analysis unchanged. Backup: ${backup}`);
  }
} finally { await db.destroy(); }

import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
const require = createRequire(resolve('package.json'));
const knex = require('knex');
const expected = process.env.DATABASE_NAME;
assert.match(expected ?? '', /_qa_nia_\d{13}$/);
assert.equal(process.env.AI_PROVIDER, 'openai');
assert.equal(process.env.OPENAI_API_KEY, 'qa-fixture-key-never-sent');
const db = knex({ client: 'pg', connection: { host: process.env.DATABASE_HOST, port: Number(process.env.DATABASE_PORT), database: expected, user: process.env.DATABASE_USER, password: process.env.DATABASE_PASSWORD } });
const migrations = resolve('migrations');
const names = ['202611200001_nia.js', '202611200002_mediaAiQueue.js', '202611200003_niaActionWorkflow.js', '202611200004_mediaProviderSnapshot.js', '202611200005_mediaAnalysisTrace.js', '202611210001_productGroupRevision.js', '202611210002_canonicalSpecs.js', '202611210003_requestWork.js', '202611220001_operations.js', '202611220002_slaScan.js', '202611220003_customerMatching.js', '202611280001_variantAttributeBulk.js', '202611300001_importFieldPreview.js', '202612010001_selectionCategoryConfig.js', '202612020001_selectionPermissions.js', '202612020002_selectionRestore.js','202612030001_importFailureNotifications.js','202612030002_mediaOperations.js','202612030003_contentOperations.js','202612030004_editorialOperations.js','202612040001_editorialWriteVersions.js','202612050001_accountSecurityEvents.js','202612110001_niaAgent.js'];
async function snapshot() {
  const result = {};
  for (const table of ['contact_request', 'quote_request', 'quote_item', 'product_group', 'product_variant', 'file_metadata', 'media_intake_item']) result[table] = Number((await db(table).count('* as total').first()).total);
  result.media_analysis_hash = (await db.raw("select md5(string_agg(id::text || coalesce(local_analysis::text, ''), ',' order by id)) as hash from media_intake_item")).rows[0].hash;
  for (const table of ['variant_attribute', 'variant_spec', 'product_spec']) result[`${table}_hash`] = (await db.raw('select md5(string_agg(row_to_json(raw)::text, chr(10) order by raw.id)) as hash from ?? as raw', [table])).rows[0].hash;
  return result;
}
try {
  assert.equal((await db.raw('select current_database() as name')).rows[0].name, expected);
  const before = await snapshot();
  for (const name of [...names].reverse()) await db.migrate.down({ directory: migrations, name });
  assert.equal(await db.schema.hasTable('nia_conversation'), false);
  assert.equal(await db.schema.hasTable('technical_spec_review'), false);
  assert.deepEqual(await snapshot(), before);
  await db.migrate.latest({ directory: migrations });
  assert.equal(await db.schema.hasTable('nia_action_proposal'), true);
  assert.equal(await db.schema.hasTable('media_ai_job'), true);
  assert.equal(await db.schema.hasTable('technical_spec_review'), true);
  assert.deepEqual(await snapshot(), before);
  console.log('PASS QA down/up: original business row counts and legacy local_analysis unchanged. NIA-only QA history intentionally rebuilt.');
} finally { await db.destroy(); }

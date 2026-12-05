import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const workspace = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const requireApi = createRequire(join(workspace, 'api/package.json'));
const env = requireApi('dotenv').parse(readFileSync(join(workspace, 'api/.env')));
const { Client } = requireApi('pg');
const state = JSON.parse(readFileSync(join(workspace, 'tmp/nia-qa/state.json'), 'utf8'));
if (state.source !== env.DATABASE_NAME || state.database === state.source || !/_qa_nia_\d{13}$/.test(state.database)) throw new Error('Identity comparison requires the isolated QA clone');
const config = { host: env.DATABASE_HOST, port: Number(env.DATABASE_PORT), user: env.DATABASE_USER, password: env.DATABASE_PASSWORD, options: '-c default_transaction_read_only=on' };
const source = new Client({ ...config, database: state.source });
const qa = new Client({ ...config, database: state.database });
const hash = (rows) => createHash('sha256').update(JSON.stringify(rows)).digest('hex');
try {
  await Promise.all([source.connect(), qa.connect()]);
  const original = (await source.query('SELECT id, model_code, sku FROM product_variant ORDER BY id')).rows;
  const copied = (await qa.query('SELECT id, model_code, sku FROM product_variant WHERE id = ANY($1::uuid[]) ORDER BY id', [original.map((row) => row.id)])).rows;
  const pending = (await source.query('SELECT id, import_batch_id, external_code, model_code, sku FROM pending_variant ORDER BY id')).rows;
  const copiedPending = (await qa.query('SELECT id, import_batch_id, external_code, model_code, sku FROM pending_variant WHERE id = ANY($1::uuid[]) ORDER BY id', [pending.map((row) => row.id)])).rows;
  const report = {
    source: state.source, database: state.database, checked_at: new Date().toISOString(),
    original_variant_count: original.length, matched_variant_count: copied.length,
    original_identity_sha256: hash(original), qa_original_identity_sha256: hash(copied),
    original_pending_variant_count: pending.length, matched_pending_variant_count: copiedPending.length,
    original_pending_identity_sha256: hash(pending), qa_original_pending_identity_sha256: hash(copiedPending),
    passed: original.length > 0 && hash(original) === hash(copied) && hash(pending) === hash(copiedPending),
    scope: 'All original variant IDs, manufacturer model codes and legacy internal SKU values; pending imports also retain batch/external codes; QA-only fixtures excluded; read-only connections'
  };
  writeFileSync(join(workspace, 'tmp/nia-qa/identity-preservation.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
  if (!report.passed) process.exitCode = 1;
} finally {
  await Promise.allSettled([source.end(), qa.end()]);
}

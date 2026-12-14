import {niaSourceDigest} from './nia-source-digest.mjs';
import { createRequire } from 'node:module';
import { randomBytes, randomUUID } from 'node:crypto';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkdirSync, writeFileSync, readFileSync,readdirSync, existsSync, openSync, closeSync, copyFileSync, unlinkSync, statfsSync } from 'node:fs';
import { spawn, spawnSync } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';

const workspace = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const requireApi = createRequire(join(workspace, 'api/package.json'));
const dotenv = requireApi('dotenv');
const { Client } = requireApi('pg');
const local = dotenv.parse(readFileSync(join(workspace, 'api/.env')));
const runtime = join(workspace, 'tmp/nia-qa');
mkdirSync(runtime, { recursive: true });
const temporary = join(runtime, 'temp');
mkdirSync(temporary, { recursive: true });
const unitTemporary=join(dirname(workspace),'CodexQATemp',basename(workspace));
mkdirSync(unitTemporary,{recursive:true});
const networkDirectory=join(runtime,`network-workers-${randomUUID()}`);
mkdirSync(networkDirectory,{recursive:true});
const source = local.DATABASE_NAME;
const previous = process.argv.includes('--reuse') && existsSync(join(runtime, 'state.json')) ? JSON.parse(readFileSync(join(runtime, 'state.json'), 'utf8')) : null;
const database = previous?.database ?? `${source}_qa_nia_${Date.now()}`;
if (!source || database === source || !/^[A-Za-z0-9_]+_qa_nia_\d{13}$/.test(database)) throw new Error('Unsafe QA database name');
const env = { ...process.env, ...local, NODE_ENV: 'test', DATABASE_NAME: database,
  TEMP: temporary, TMP: temporary, TMPDIR: temporary, npm_config_cache: join(runtime, 'npm-cache'),
  AI_PROVIDER: 'openai', AI_LIVE_REQUESTS_ENABLED: 'true', OPENAI_API_KEY: 'qa-fixture-key-never-sent', OPENAI_MODEL: 'qa-fixture-model', OPENAI_BASE_URL: 'https://nia-qa.invalid/v1', AI_VISION_ENABLED:'true',
  JWT_ACCESS_SECRET: randomBytes(48).toString('hex'), JWT_REFRESH_SECRET: randomBytes(48).toString('hex'),
  FILE_STORAGE_DRIVER: 'local',
  RECAPTCHA_ENABLED: 'false', NEXT_PUBLIC_RECAPTCHA_ENABLED: 'false', NEXT_PUBLIC_RECAPTCHA_SITE_KEY: '',
  PORT: '4100', CORS_ORIGINS: 'http://localhost:3101,http://127.0.0.1:3101,http://localhost:3100,http://127.0.0.1:3100',
  API_BASE_URL: 'http://127.0.0.1:4100', NEXT_PUBLIC_API_BASE_URL: 'http://127.0.0.1:4100',
  ADMIN_BASE_URL: 'http://localhost:3101', FRONTEND_BASE_URL: 'http://localhost:3100',
  NEXT_PUBLIC_PUBLIC_SITE_URL: 'http://localhost:3100', NEXT_DIST_DIR: '.next-nia-qa',
  ADMIN_QA_EMAIL: local.SUPER_ADMIN_EMAIL, ADMIN_QA_PASSWORD: local.SUPER_ADMIN_PASSWORD,
  QA_MUTATING_TESTS_CONFIRMED: '1', NIA_QA_DATABASE: database,
  NIA_QA_AUTH_PATH: join(runtime, `auth-${randomUUID()}.json`),
  NIA_NETWORK_AUDIT_PATH: join(runtime, 'network-audit.json'),NIA_NETWORK_AUDIT_DIR:networkDirectory };
const client = new Client({ host: local.DATABASE_HOST, port: Number(local.DATABASE_PORT), user: local.DATABASE_USER, password: local.DATABASE_PASSWORD, database: 'postgres' });
const children = [];
const onlySpec = process.argv.find((arg) => arg.startsWith('--spec='))?.slice(7);
if (onlySpec && !/^[a-zA-Z][a-zA-Z0-9_-]*\.spec\.ts$/.test(onlySpec)) throw new Error('Invalid focused E2E spec name');
const productionAdmin=process.argv.includes('--build');
const agentOnly=process.argv.includes('--agent-only');
const uiOnly=process.argv.includes('--ui-only');
if(uiOnly&&(!onlySpec||!previous||!productionAdmin))throw new Error('UI-only verification requires an explicit spec, an existing QA database and production builds');
const sourceAtStart=niaSourceDigest(workspace);
const agentSpecs=['nia.spec.ts','mediaAssistant.spec.ts','variantBulkAttributes.spec.ts'];
const summary = { database, ai_provider: 'openai_with_test_http_transport', live_requests_enabled: true, live_verified: false, validation_mode:uiOnly?'focused_ui':agentOnly?'focused_agent':'complete_stages',admin_runtime:productionAdmin?'production':'development',frontend_runtime:productionAdmin?'production':'development',e2e_scope:onlySpec||(agentOnly?'nia_agent':'all'),e2e_specs:onlySpec?[onlySpec]:agentOnly?agentSpecs:[],source:sourceAtStart, stages: [] };
async function run(label, args, cwd, extra = {}) {
  const logfile = join(runtime, label + '.log');
  const output = openSync(logfile, 'w');
  const guarded=cwd===join(workspace,'api')&&args.includes('--test')&&!args.includes(join(workspace,'scripts/qa/deny-external-ai.cjs'))?['--require',join(workspace,'scripts/qa/deny-external-ai.cjs'),...args]:args;
  if (cwd===join(workspace,'api') && args.includes('--test')) guarded.unshift('--require',join(workspace,'api/tests/fixtures/preloadNia.cjs'));
  const child = spawn(process.execPath, guarded, { cwd, env: { ...env, ...extra }, windowsHide: true, stdio: ['ignore', output, output] });
  closeSync(output);
  const code = await new Promise((ok, fail) => { child.on('error', fail); child.on('exit', ok); });
  summary.stages.push({ label, passed: code === 0, log: logfile });
  writeFileSync(join(runtime, 'summary.json'), JSON.stringify(summary, null, 2));
  if (code !== 0) throw new Error(`${label} failed; see ${logfile}`);
  console.log(`PASS ${label}`);
}
async function waitHttp(url, child) {
  for (let attempt = 0; attempt < 160; attempt++) {
    if (child && child.exitCode !== null) throw new Error(`Runtime exited before responding: ${url}`);
    try { const response = await fetch(url, { signal: AbortSignal.timeout(1500) }); if (response.status < 500) return; } catch {}
    await delay(500);
  }
  throw new Error(`Runtime did not start: ${url}`);
}
function start(label, args, cwd, extra = {}) {
  const logfile = join(runtime, label + '.log');
  const output = openSync(logfile, 'w');
  const startArgs = cwd===join(workspace,'api') ? ['--require',join(workspace,'api/tests/fixtures/preloadNia.cjs'),...args] : args;
  const child = spawn(process.execPath, startArgs, { cwd, env: { ...env, ...extra }, windowsHide: true, stdio: ['ignore', output, output] });
  closeSync(output);
  children.push(child); return child;
}
try {
  for (const port of [4100, 3101, 3100]) {
    try { await fetch(`http://127.0.0.1:${port}`, { signal: AbortSignal.timeout(500) }); throw new Error(`QA port busy: ${port}`); }
    catch (error) { if (String(error).includes('QA port busy')) throw error; }
  }
  await client.connect();
  if (!['127.0.0.1','localhost','::1'].includes(local.DATABASE_HOST)) throw new Error('QA requires a local PostgreSQL server');
  const dataDirectory = (await client.query('show data_directory')).rows[0].data_directory;
  const disk = statfsSync(dataDirectory);
  if (disk.bavail * disk.bsize < 1024 ** 3) throw new Error('PostgreSQL disk has less than 1 GiB available; free space before QA writes');
  if (!previous) {
    const pg = 'C:/Program Files/PostgreSQL/18_new/bin';
    const dump = join(runtime, database + '.dump');
    const pgEnv = { ...env, PGPASSWORD: local.DATABASE_PASSWORD };
    const common = ['--host', local.DATABASE_HOST, '--port', local.DATABASE_PORT, '--username', local.DATABASE_USER];
    const saved = spawnSync(join(pg, 'pg_dump.exe'), [...common, '--format=custom', '--file', dump, source], { env: pgEnv, windowsHide: true, encoding: 'utf8' });
    if (saved.status !== 0) throw new Error('QA pg_dump failed');
    await client.query(`CREATE DATABASE "${database}"`);
    const restored = spawnSync(join(pg, 'pg_restore.exe'), [...common, '--no-owner', '--no-privileges', '--dbname', database, dump], { env: pgEnv, windowsHide: true, encoding: 'utf8' });
    if (restored.status !== 0) throw new Error('QA pg_restore failed');
    // pg_dump does not carry planner statistics; fresh clones otherwise choose
    // pathological plans for public facet joins before autovacuum catches up.
    const restoredClient = new Client({ host: local.DATABASE_HOST, port: Number(local.DATABASE_PORT), user: local.DATABASE_USER, password: local.DATABASE_PASSWORD, database });
    try { await restoredClient.connect(); await restoredClient.query('ANALYZE'); }
    finally { await restoredClient.end(); }
    writeFileSync(join(runtime, 'state.json'), JSON.stringify({ database, source, created_at: new Date().toISOString() }));
  }
  await client.end();
  await run('migration', ['node_modules/knex/bin/cli.js', 'migrate:latest', '--knexfile', 'knexfile.js'], join(workspace, 'api'));
  if(!uiOnly)await run('migration-rehearsal', [join(workspace, 'scripts/qa/nia-migration-rehearsal.mjs')], join(workspace, 'api'));
  await run('api-build', ['node_modules/@nestjs/cli/bin/nest.js', 'build'], join(workspace, 'api'));
  await run('nia-new-business-integration',['--require','ts-node/register','--test','tests/integration/niaBusinessActions.test.ts'],join(workspace,'api'));
  await run('product-revision-resolution',['--require','ts-node/register','--test','tests/integration/productRevisionResolution.test.ts'],join(workspace,'api'));
  await run('product-information',['--require','ts-node/register','--test','tests/integration/productInformation.test.ts'],join(workspace,'api'));
  if(agentOnly) {
    await run('nia-agent-unit',['--require','ts-node/register','--test','--test-concurrency=2','tests/unit/*.test.ts'],join(workspace,'api'),{TEMP:unitTemporary,TMP:unitTemporary,TMPDIR:unitTemporary});
    await run('nia-agent-integration',['--require','ts-node/register','--test','--test-concurrency=1','tests/integration/niaAgent.test.ts','tests/integration/nia.test.ts','tests/integration/niaVariantActions.test.ts','tests/integration/niaVariantConcurrency.test.ts'],join(workspace,'api'));
    await run('nia-business-regression',['--require','ts-node/register','--test','--test-concurrency=1','tests/integration/importFieldPreviews.test.ts','tests/integration/importProductRevisions.test.ts','tests/integration/mediaIntake.test.ts','tests/integration/mediaProductRevisions.test.ts','tests/integration/requestWork.test.ts','tests/integration/contentOperations.test.ts','tests/integration/operationsOverview.test.ts','tests/integration/operationsReporting.test.ts','tests/integration/requestReporting.test.ts','tests/integration/productReporting.test.ts'],join(workspace,'api'));
  }
  if(!uiOnly&&!agentOnly){
  // The outside-root intake tests need a temp directory outside the development
  // intake root. Keep it on the workspace volume without relaxing intake guards.
  await run('api-all-unit', ['--require',join(workspace,'scripts/qa/deny-external-ai.cjs'),'--require', 'ts-node/register', '--test', '--test-concurrency=2', 'tests/unit/*.test.ts'], join(workspace, 'api'),{TEMP:unitTemporary,TMP:unitTemporary,TMPDIR:unitTemporary});
  await run('postgres-integration', ['--require', 'ts-node/register', '--test','--test-concurrency=1', 'tests/integration/nia.test.ts','tests/integration/niaVariantActions.test.ts','tests/integration/niaVariantConcurrency.test.ts','tests/integration/niaAgent.test.ts'], join(workspace, 'api'));
  await run('product-revisions-integration', ['--require', 'ts-node/register', '--test', 'tests/integration/productRevisions.test.ts'], join(workspace, 'api'));
  await run('product-child-revision-core-unit', ['--require', join(workspace, 'scripts/qa/deny-external-ai.cjs'), '--require', 'ts-node/register', '--test', 'tests/unit/productChildRevisionPolicy.test.ts'], join(workspace, 'api'));
  await run('product-child-revision-core-integration', ['--require', join(workspace, 'scripts/qa/deny-external-ai.cjs'), '--require', 'ts-node/register', '--test', 'tests/integration/productChildRevisionCore.test.ts', 'tests/integration/productChildConcurrency.test.ts'], join(workspace, 'api'));
  await run('product-child-services-integration', ['--require', join(workspace, 'scripts/qa/deny-external-ai.cjs'), '--require', 'ts-node/register', '--test', 'tests/integration/productChildRevisions.test.ts'], join(workspace, 'api'));
  await run('product-gallery-revision-integration', ['--require', join(workspace, 'scripts/qa/deny-external-ai.cjs'), '--require', 'ts-node/register', '--test','--test-concurrency=1', 'tests/integration/productGalleryRevisions.test.ts','tests/integration/productGalleryFileConcurrency.test.ts'], join(workspace, 'api'));
  await run('media-product-revision-integration', ['--require', join(workspace, 'scripts/qa/deny-external-ai.cjs'), '--require', 'ts-node/register', '--test','--test-concurrency=1', 'tests/integration/mediaIntake.test.ts','tests/integration/mediaProductRevisions.test.ts','tests/integration/mediaProductConcurrency.test.ts','tests/integration/mediaProductBatch.test.ts'], join(workspace, 'api'));
  await run('technical-specs-unit', ['--require', 'ts-node/register', '--test', '--test-concurrency=2', 'tests/unit/canonicalSpecs.test.ts', 'tests/unit/technicalFacts.test.ts', 'tests/unit/importmapping.test.ts', 'tests/unit/auditLogAccess.test.ts', 'tests/unit/public-facets.test.ts', 'tests/unit/permissionDependencies.test.ts'], join(workspace, 'api'));
  await run('technical-specs-integration', ['--require', 'ts-node/register', '--test', 'tests/integration/technicalSpecs.test.ts'], join(workspace, 'api'));
  await run('request-work-unit', ['--require', 'ts-node/register', '--test', 'tests/unit/requestWorkPolicy.test.ts', 'tests/unit/requestAssignment.test.ts', 'tests/unit/publicQuoteRequiredItems.test.ts'], join(workspace, 'api'));
  await run('request-work-integration', ['--require', 'ts-node/register', '--test', 'tests/integration/requestWork.test.ts'], join(workspace, 'api'));
  await run('customer-permissions-integration', ['--require', 'ts-node/register', '--test', 'tests/integration/customerPermissions.test.ts'], join(workspace, 'api'));
  await run('customer-mutations-integration', ['--require', 'ts-node/register', '--test','--test-concurrency=1', 'tests/integration/customerMutations.test.ts','tests/integration/customerMutationConcurrency.test.ts'], join(workspace, 'api'));
  await run('variant-bulk-attributes-integration', ['--require','ts-node/register','--test','--test-concurrency=1','tests/integration/variantBulkAttributes.test.ts','tests/integration/variantBulkConcurrency.test.ts'],join(workspace,'api'));
  await run('import-preservation-integration', ['--require','ts-node/register','--test','--test-concurrency=1','tests/integration/importPreservation.test.ts'],join(workspace,'api'));
  await run('import-field-revision-integration', ['--require','ts-node/register','--test','--test-concurrency=1','tests/integration/importFieldConcurrency.test.ts','tests/integration/importFieldPreviews.test.ts','tests/integration/importProductRevisions.test.ts'],join(workspace,'api'));
  await run('customer-source-paging-integration', ['--require', join(workspace, 'scripts/qa/deny-external-ai.cjs'), '--require', 'ts-node/register', '--test', 'tests/integration/customerSourcePaging.test.ts'], join(workspace, 'api'));
  await run('customer-matching-integration', ['--require', join(workspace, 'scripts/qa/deny-external-ai.cjs'), '--require', 'ts-node/register', '--test', 'tests/integration/customerMatching.test.ts', 'tests/integration/customerMatchReview.test.ts'], join(workspace, 'api'));
  await run('public-submission-integration', ['--require', join(workspace, 'scripts/qa/deny-external-ai.cjs'), '--require', 'ts-node/register', '--test', 'tests/integration/publicSubmission.test.ts'], join(workspace, 'api'));
  await run('operations-unit', ['--require', join(workspace, 'scripts/qa/deny-external-ai.cjs'), '--require', 'ts-node/register', '--test', '--test-concurrency=2', 'tests/unit/operationsPolicy.test.ts', 'tests/unit/operationsRules.test.ts', 'tests/unit/slaCalendar.test.ts', 'tests/unit/operationsStreamEnvelope.test.ts'], join(workspace, 'api'));
  await run('operations-integration', ['--require', join(workspace, 'scripts/qa/deny-external-ai.cjs'), '--require', 'ts-node/register', '--test', 'tests/integration/operations.test.ts'], join(workspace, 'api'));
  await run('account-security-integration',['--require','ts-node/register','--test','--test-concurrency=1','tests/integration/accountSecurityEvents.test.ts','tests/integration/accountSecurityConcurrency.test.ts'],join(workspace,'api'));
  await run('import-operations-integration',['--require','ts-node/register','--test','--test-concurrency=1','tests/integration/importOperations.test.ts'],join(workspace,'api'));
  await run('media-operations-integration',['--require','ts-node/register','--test','--test-concurrency=1','tests/integration/mediaOperations.test.ts'],join(workspace,'api'));
  await run('content-operations-integration',['--require','ts-node/register','--test','--test-concurrency=1','tests/integration/contentOperations.test.ts'],join(workspace,'api'));
  await run('editorial-operations-integration',['--require','ts-node/register','--test','--test-concurrency=1','tests/integration/editorialOperations.test.ts'],join(workspace,'api'));
  await run('operations-overview-integration',['--require','ts-node/register','--test','--test-concurrency=1','tests/integration/operationsOverview.test.ts'],join(workspace,'api'));
  await run('operations-reporting-integration',['--require','ts-node/register','--test','--test-concurrency=1','tests/integration/operationsReporting.test.ts'],join(workspace,'api'));
  await run('product-reporting-integration',['--require','ts-node/register','--test','--test-concurrency=1','tests/integration/productReporting.test.ts'],join(workspace,'api'));
  await run('request-reporting-integration',['--require','ts-node/register','--test','--test-concurrency=1','tests/integration/requestReporting.test.ts'],join(workspace,'api'));
  await run('product-child-operations-integration', ['--require', join(workspace, 'scripts/qa/deny-external-ai.cjs'), '--require', 'ts-node/register', '--test', 'tests/integration/productChildOperations.test.ts'], join(workspace, 'api'));
  await run('operations-sla-integration', ['--require', join(workspace, 'scripts/qa/deny-external-ai.cjs'), '--require', 'ts-node/register', '--test', 'tests/integration/operationsSla.test.ts'], join(workspace, 'api'));
  await run('comparison-unit', ['--require', join(workspace, 'scripts/qa/deny-external-ai.cjs'), '--require', 'ts-node/register', '--test', 'tests/unit/productComparison.test.ts', 'tests/unit/selectionPolicy.test.ts'], join(workspace, 'api'));
  await run('selection-config-integration',['--require','ts-node/register','--test','--test-concurrency=1','tests/integration/selectionConfig.test.ts'],join(workspace,'api'));
  await run('selection-access-integration',['--require','ts-node/register','--test','--test-concurrency=1','tests/integration/selectionAccess.test.ts'],join(workspace,'api'));
  await run('selection-preview-restore-integration',['--require','ts-node/register','--test','--test-concurrency=1','tests/integration/selectionPreviewRestore.test.ts'],join(workspace,'api'));
  await run('selection-engine-integration',['--require','ts-node/register','--test','--test-concurrency=1','tests/integration/technicalSnapshotBatch.test.ts','tests/integration/productSelection.test.ts','tests/integration/selectionCategoryOverride.test.ts','tests/integration/selectionDictionary.test.ts'],join(workspace,'api'));
  await run('selection-category-coverage',['--require','ts-node/register','--test','--test-concurrency=1','tests/integration/selectionCategoryCoverage.test.ts'],join(workspace,'api'));
  await run('comparison-integration', ['--require', join(workspace, 'scripts/qa/deny-external-ai.cjs'), '--require', 'ts-node/register', '--test', 'tests/integration/productComparison.test.ts'], join(workspace, 'api'));
  }
  const apiRuntime = start('api-runtime', ['--require', join(workspace, 'scripts/qa/deny-external-ai.cjs'), 'dist/main.js'], join(workspace, 'api'));
  await waitHttp('http://127.0.0.1:4100/health', apiRuntime);
  if (process.argv.includes('--build')) {
    for (const directory of ['admin', 'frontend']) {
      await run(`${directory}-production-build`, ['node_modules/next/dist/bin/next', 'build', '--webpack'], join(workspace, directory), {
        NODE_ENV: 'production', NEXT_DIST_DIR: '.next-nia-build', NEXT_TELEMETRY_DISABLED: '1'
      });
    }
  } else {
    // The existing route-visibility test starts a real production Next server.
    // Its build must be current and distinct from the later QA dev runtime.
    await run('frontend-production-build', ['node_modules/next/dist/bin/next', 'build', '--webpack'], join(workspace, 'frontend'), {NODE_ENV:'production',NEXT_DIST_DIR:'.next-nia-build',NEXT_TELEMETRY_DISABLED:'1'});
  }
  await run('frontend-unit', ['--test', 'tests/*.test.mjs'], join(workspace, 'frontend'), {NEXT_DIST_DIR:'.next-nia-build'});
  // Route compilation in Next dev can reload a different open editor tab.
  // Build runs exercise the production Admin so multi-tab stale-form tests
  // observe business concurrency rather than Fast Refresh state loss.
  const nextArgs = ['node_modules/next/dist/bin/next',...(productionAdmin?['start']:['dev','--webpack']), '--port', '3101'];
  const adminEnv={NODE_ENV:productionAdmin?'production':'development',NEXT_DIST_DIR:productionAdmin?'.next-nia-build':'.next-nia-qa'};
  let adminRuntime = start('admin-runtime', nextArgs, join(workspace, 'admin'), adminEnv);
  try { await waitHttp('http://localhost:3101/admin/login', adminRuntime); }
  catch (error) {
    if (adminRuntime.exitCode === null) throw error;
    adminRuntime = start('admin-runtime-retry', nextArgs, join(workspace, 'admin'), adminEnv);
    await waitHttp('http://localhost:3101/admin/login', adminRuntime);
  }
  const frontendArgs = ['node_modules/next/dist/bin/next',...(productionAdmin?['start']:['dev','--webpack']), '--port', '3100'];
  const frontendEnv={NODE_ENV:productionAdmin?'production':'development',NEXT_DIST_DIR:productionAdmin?'.next-nia-build':'.next-nia-qa'};
  let frontendRuntime = start('frontend-runtime', frontendArgs, join(workspace, 'frontend'), frontendEnv);
  try { await waitHttp('http://localhost:3100', frontendRuntime); }
  catch (error) {
    if (frontendRuntime.exitCode === null) throw error;
    frontendRuntime = start('frontend-runtime-retry', frontendArgs, join(workspace, 'frontend'), frontendEnv);
    await waitHttp('http://localhost:3100', frontendRuntime);
  }
  // Share one real QA login across worker restarts. AuthGuard still checks each
  // API request, and custom-user journeys authenticate their own actors.
  const authenticated = await fetch('http://127.0.0.1:4100/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: env.ADMIN_QA_EMAIL, password: env.ADMIN_QA_PASSWORD }) });
  if (!authenticated.ok) throw new Error(`QA authentication failed: ${authenticated.status}`);
  const session = (await authenticated.json()).data;
  if (!session?.access_token || !session?.refresh_token) throw new Error('Invalid QA authentication response');
  writeFileSync(env.NIA_QA_AUTH_PATH, JSON.stringify(session), { mode: 0o600 });
  writeFileSync(join(runtime,'qa-auth-refresh.json'),JSON.stringify({count:0,tokens_logged:false}));
  await run('playwright-e2e', ['node_modules/@playwright/test/cli.js', 'test', ...(onlySpec?[onlySpec]:agentOnly?agentSpecs:[]), '--config', 'tests/nia.config.ts'], join(workspace, 'admin'));
  await run('product-identity-preservation', [join(workspace, 'scripts/qa/check-product-identities.mjs')], workspace);
  const workerFiles=readdirSync(networkDirectory).filter(name=>/^\d+-[a-f0-9-]{36}\.json$/.test(name));
  const network=workerFiles.reduce((total,name)=>{
    const audit=JSON.parse(readFileSync(join(networkDirectory,name),'utf8'));
    if(!Number.isSafeInteger(audit.allowed_loopback_requests)||!Number.isSafeInteger(audit.blocked_external_requests)||audit.allowed_loopback_requests<0||audit.blocked_external_requests<0)throw new Error('Invalid per-process network evidence');
    return{allowed_loopback_requests:total.allowed_loopback_requests+audit.allowed_loopback_requests,blocked_external_requests:total.blocked_external_requests+audit.blocked_external_requests,observed_processes:total.observed_processes+1};
  },{allowed_loopback_requests:0,blocked_external_requests:0,observed_processes:0});
  if(network.observed_processes===0)throw new Error('Missing per-process network evidence');
  writeFileSync(env.NIA_NETWORK_AUDIT_PATH,JSON.stringify(network));
  if (network.blocked_external_requests !== 0) throw new Error('External request attempted despite fixture transport');
  summary.network = network;
  if (!onlySpec) {
    const accepted = join(runtime, `accepted-${Date.now()}`);
    mkdirSync(accepted, { recursive: true });
    for (const path of [...summary.stages.map((stage) => stage.log), ...['playwright-results.json', 'network-audit.json', 'identity-preservation.json', 'technical-facts-desktop.png', 'technical-facts-mobile.png', 'product-identity-mobile.png', 'product-identity-public.png', 'product-identity-quote.png', 'product-identity-import.png','product-child-revision-mobile.png','product-child-metadata-mobile.png','product-child-highlight-mobile.png','product-gallery-revision-mobile.png','media-product-revision-mobile.png','customer-mutation-mobile.png','variant-bulk-attribute-mobile.png','nia-variant-proposal-mobile.png','import-fields-320.png','import-fields-390.png','import-fields-768.png','import-fields-1440.png','import-revision-320.png','import-revision-390.png','import-revision-1440.png'].map((name) => join(runtime, name))]) {
      if (existsSync(path)) copyFileSync(path, join(accepted, basename(path)));
    }
    summary.accepted_artifacts = accepted;
    const acceptedNetwork=join(accepted,'network-workers');mkdirSync(acceptedNetwork);
    for(const name of workerFiles)copyFileSync(join(networkDirectory,name),join(acceptedNetwork,name));
    writeFileSync(join(accepted, 'summary.json'), JSON.stringify({ ...summary, passed: true }, null, 2));
  }
  if(niaSourceDigest(workspace).sha256!==sourceAtStart.sha256)throw new Error('Application or test sources changed during acceptance; do not activate this run');
  summary.passed = true;
  console.log('PASS NIA fixture-transport suite. No external AI HTTP requests.');
} finally {
  for (const child of children.reverse()) {
    // An exited runtime's PID may already belong to an unrelated user process.
    if(!child.pid||child.exitCode!==null||child.signalCode!==null)continue;
    if (process.platform === 'win32') spawnSync('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
    else child.kill('SIGTERM');
  }
  await client.end().catch(() => {});
  if (existsSync(env.NIA_QA_AUTH_PATH)) unlinkSync(env.NIA_QA_AUTH_PATH);
  writeFileSync(join(runtime, 'summary.json'), JSON.stringify(summary, null, 2));
}

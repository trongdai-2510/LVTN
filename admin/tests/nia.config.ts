import { defineConfig, devices } from '@playwright/test';

if (process.env.OPENAI_API_KEY !== 'qa-fixture-key-never-sent' || process.env.AI_PROVIDER !== 'openai' || process.env.AI_LIVE_REQUESTS_ENABLED !== 'true' || !/_qa_nia_\d{13}$/.test(process.env.NIA_QA_DATABASE ?? '')) {
  throw new Error('NIA E2E requires a test-only HTTP transport, a synthetic key and an isolated NIA QA database.');
}
export default defineConfig({
  testDir: './e2e', testMatch: ['accountSecurity.spec.ts','productReporting.spec.ts','operationsReporting.spec.ts','requestProductFilters.spec.ts','editorialOperations.spec.ts','contentOperations.spec.ts','mediaOperations.spec.ts','dashboard.spec.ts','dashboardPriority.spec.ts','importOperations.spec.ts','selectionDictionary.spec.ts','requestReporting.spec.ts','selectionPreviewRestore.spec.ts','productSelection.spec.ts','selectionConfig.spec.ts','importFields.spec.ts','importPreservation.spec.ts','variantBulkAttributes.spec.ts','customerMutations.spec.ts','requestWriteCoordination.spec.ts','productChildRevisions.spec.ts', 'customerSourcePaging.spec.ts', 'customerMatching.spec.ts', 'productComparison.spec.ts', 'operations.spec.ts', 'nia.spec.ts', 'mediaAssistant.spec.ts', 'authBoundary.spec.ts', 'quotecontract.spec.ts', 'productRevisions.spec.ts', 'technicalSpecs.spec.ts', 'productIdentity.spec.ts', 'requestWork.spec.ts', 'followup.spec.ts','serviceReview.spec.ts', 'productworkspace.spec.ts', 'productsearch.spec.ts', 'admin-export.spec.ts', 'domainimportux.spec.ts', 'role-user-journeys.spec.ts', 'adminsearch.spec.ts'], timeout: 90_000,
  expect: { timeout: 25_000 }, workers: 1, fullyParallel: false, retries: 0,
  outputDir: '../../tmp/nia-qa/browser-results',
  reporter: [['list'], ['html', { outputFolder: '../../tmp/nia-qa/playwright-report', open: 'never' }], ['json', { outputFile: '../../tmp/nia-qa/playwright-results.json' }]],
  use: { baseURL: process.env.ADMIN_BASE_URL, trace: 'retain-on-failure', screenshot: 'only-on-failure' },
  projects: [{ name: 'chrome', use: { ...devices['Desktop Chrome'], channel: 'chrome' } }]
});

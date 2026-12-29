import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: 'tests/e2e',
  globalSetup: './tests/e2e/global-setup.ts',
  timeout: 60_000,
  expect: { timeout: 15_000 },
  // Several browsers per test, so more workers would disturb the timing checks.
  // Shared CI machines are slower and have fewer cores, where timing checks can fail by chance.
  workers: process.env.CI ? 1 : 2,
  retries: process.env.CI ? 2 : 0,
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  reporter: 'list',
  outputDir: `test-results/${process.env.LONG ? 'long' : 'normal'}`,
  // These run with `npm run test:drift` and `npm run test:relays`.
  ...(process.env.LONG ? {} : { grepInvert: /@long|@public/ }),
});

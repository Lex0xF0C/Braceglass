import { defineConfig, devices } from '@playwright/test';

const isCi = Boolean(
  (globalThis as { readonly process?: { readonly env?: { readonly CI?: string } } }).process?.env
    ?.CI,
);

// The feature specs run in Chromium, Firefox, and WebKit. The performance budgets, size tiers, and
// offline support were measured and are checked in Chromium only.
const CHROMIUM_ONLY = /(perf|tiers|offline)\.spec\.ts$/;

export default defineConfig({
  testDir: '.',
  testMatch: /\.spec\.ts$/,
  fullyParallel: !isCi,
  ...(isCi ? { workers: 1 } : {}),
  retries: 0,
  timeout: 120_000,
  // The GitHub reporter turns failures into annotations on the CI run.
  reporter: isCi ? [['list'], ['github']] : [['list']],
  outputDir: '../../test-results',
  use: {
    baseURL: 'http://127.0.0.1:3000/',
    trace: 'off',
  },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    { name: 'firefox', use: { ...devices['Desktop Firefox'] }, testIgnore: CHROMIUM_ONLY },
    { name: 'webkit', use: { ...devices['Desktop Safari'] }, testIgnore: CHROMIUM_ONLY },
  ],
  webServer: {
    command: 'npx vite preview --host 127.0.0.1 --port 3000',
    cwd: '../..',
    url: 'http://127.0.0.1:3000/',
    reuseExistingServer: false,
    timeout: 30_000,
  },
});

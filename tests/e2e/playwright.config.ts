import { defineConfig, devices } from '@playwright/test';

const isCi = Boolean(
  (globalThis as { readonly process?: { readonly env?: { readonly CI?: string } } }).process?.env
    ?.CI,
);

// Chromium only for now; Firefox and WebKit join when the M3 accessibility pass lands.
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
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command: 'npx vite preview --host 127.0.0.1 --port 3000',
    cwd: '../..',
    url: 'http://127.0.0.1:3000/',
    reuseExistingServer: false,
    timeout: 30_000,
  },
});

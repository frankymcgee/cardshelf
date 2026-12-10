import { fileURLToPath } from 'node:url';
import { defineConfig } from '@playwright/test';
const chromiumLaunch = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE ? {
  executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu', '--disable-software-rasterizer']
} : {};
export default defineConfig({
  testDir: '.', testMatch: 'local-scanning.spec.mjs', workers: 1, retries: 0, timeout: 60000,
  outputDir: '../../test-results/local-scanning', reporter: 'list',
  use: { baseURL: 'http://127.0.0.1:4204', serviceWorkers: 'block', screenshot: 'only-on-failure', trace: 'retain-on-failure' },
  projects: [
    { name: 'desktop', use: { browserName: 'chromium', viewport: { width: 1366, height: 900 }, launchOptions: chromiumLaunch } },
    { name: 'iphone-webkit', use: { browserName: 'webkit', viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, launchOptions: {} } }
  ],
  webServer: {
    cwd: fileURLToPath(new URL('../../', import.meta.url)), command: 'node .output/server/index.mjs',
    url: 'http://127.0.0.1:4204/admin', reuseExistingServer: false, timeout: 30000,
    env: { PORT: '4204', HOST: '127.0.0.1', APP_ORIGIN: 'http://127.0.0.1:4204', NODE_ENV: 'production', EMAIL_WORKER_ENABLED: 'false', PUSH_WORKER_ENABLED: 'false', STRIPE_BILLING_ENABLED: 'false' }
  }
});

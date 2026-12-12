import { defineConfig } from '@playwright/test';

const base =
  process.env.KERNELLAB_TEST_NESTED_BASE === '1' ? '/kernellab/' : '/';

export default defineConfig({
  testDir: './tests/browser',
  fullyParallel: false,
  workers: 1,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: `http://127.0.0.1:4173${base}`,
    headless: true,
    screenshot: 'off',
    trace: 'off',
  },
  webServer: {
    command: `npm run build -- --base ${base} && npm run preview -- --host 127.0.0.1 --port 4173 --strictPort --base ${base}`,
    url: `http://127.0.0.1:4173${base}`,
    reuseExistingServer: false,
    timeout: 120_000,
  },
});

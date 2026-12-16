import { defineConfig } from '@playwright/test';

const deployments = [
  { name: 'root', base: '/', port: 4174 },
  { name: 'subpath', base: '/kernel-lab/', port: 4175 },
];

export default defineConfig({
  testDir: './tests/static',
  outputDir: '../target/static-tests',
  fullyParallel: false,
  workers: 1,
  reporter: process.env.CI
    ? [
        ['list'],
        ['html', { outputFolder: '../target/static-report', open: 'never' }],
      ]
    : 'list',
  use: {
    headless: true,
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
  },
  projects: deployments.map(({ name, base, port }) => ({
    name,
    use: { baseURL: `http://127.0.0.1:${port}${base}` },
  })),
  webServer: deployments.map(({ base, port }) => ({
    command: `node ../scripts/static-site.mjs --base ${base} --port ${port}`,
    url: `http://127.0.0.1:${port}${base}`,
    reuseExistingServer: false,
    stdout: 'pipe',
    timeout: 300_000,
  })),
});

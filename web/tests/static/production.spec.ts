import { revealLabDetails } from '../browser/disclosures';
import { Buffer } from 'node:buffer';
import { expect, test as base, type Page } from '@playwright/test';
import type { ExperimentExport } from '../../src/exports/serialize';

const test = base.extend<{ runtime: void }>({
  runtime: [
    async ({ context, page, baseURL }, use) => {
      const failures: string[] = [];
      const deployment = new URL(baseURL!);
      page.on('pageerror', (error) => failures.push(error.message));
      page.on('console', (message) => {
        if (message.type() === 'error') failures.push(message.text());
      });
      context.on('requestfailed', (request) =>
        failures.push(`${request.url()}: ${request.failure()?.errorText}`),
      );
      context.on('response', (response) => {
        if (response.status() >= 400)
          failures.push(`${response.status()}: ${response.url()}`);
        const path = new URL(response.url()).pathname;
        if (path.endsWith('.wasm'))
          expect(response.headers()['content-type']).toBe('application/wasm');
        if (path.endsWith('.js'))
          expect(response.headers()['content-type']).toMatch(
            /^(?:text|application)\/javascript/,
          );
      });
      await context.route('**/*', async (route) => {
        const request = route.request();
        const url = new URL(request.url());
        if (
          url.origin !== deployment.origin ||
          !url.pathname.startsWith(deployment.pathname) ||
          request.method() !== 'GET'
        ) {
          failures.push(
            `Unexpected runtime request: ${request.method()} ${url.href}`,
          );
          await route.abort();
        } else await route.continue();
      });
      await use();
      expect(
        failures,
        'No backend, external requests, failed assets, or console errors',
      ).toEqual([]);
    },
    { auto: true },
  ],
});

const button = (page: Page, name: string) =>
  page.getByRole('button', { name, exact: true });
async function complete(page: Page) {
  await expect(page.getByLabel('Experiment name')).toBeVisible();
  await expect(
    page
      .getByRole('status')
      .filter({ hasText: /(?:Comparison|Sweep) complete\./ }),
  ).toBeVisible();
}
async function download(page: Page, format: 'JSON' | 'CSV') {
  const pending = page.waitForEvent('download');
  await button(page, `Export ${format}`).click();
  const file = await pending;
  expect(file.suggestedFilename()).toMatch(
    new RegExp(`\\.${format.toLowerCase()}$`),
  );
  const stream = await file.createReadStream();
  const parts: Buffer[] = [];
  for await (const chunk of stream!) parts.push(Buffer.from(chunk));
  expect(await file.failure()).toBeNull();
  return Buffer.concat(parts).toString('utf8');
}

test('direct hash links, refresh, history and unknown routes need no rewrites', async ({
  page,
  request,
  baseURL,
}) => {
  await page.goto('./#/cpu');
  await expect(
    page.getByRole('heading', { name: 'CPU Scheduling', exact: true }),
  ).toBeVisible();
  await page.reload();
  await page
    .getByRole('link', { name: 'Page Replacement', exact: true })
    .click();
  await expect(
    page.getByRole('heading', { name: 'Page Replacement', exact: true }),
  ).toBeFocused();
  await page.goBack();
  await expect(
    page.getByRole('heading', { name: 'CPU Scheduling', exact: true }),
  ).toBeFocused();
  await page.goForward();
  await expect(
    page.getByRole('heading', { name: 'Page Replacement', exact: true }),
  ).toBeFocused();
  await page.goto('./#/missing');
  await expect(
    page.getByRole('heading', { name: 'Page not found', exact: true }),
  ).toBeVisible();
  await page.reload();
  await page.getByRole('link', { name: 'Return home', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: 'Operating systems lab', exact: true }),
  ).toBeVisible();
  for (const path of [
    'cpu',
    'missing.js',
    'src/main.tsx',
    'tests/browser/fixtures/contracts.ts',
    'benchmarks/browser.ts',
  ]) {
    expect((await request.get(new URL(path, baseURL!).href)).status()).toBe(
      404,
    );
  }
  if (new URL(baseURL!).pathname !== '/')
    expect(
      (await request.get(new URL('/theme.js', baseURL!).href)).status(),
    ).toBe(404);
  expect(
    await page.evaluate(
      async () => (await navigator.serviceWorker.getRegistrations()).length,
    ),
  ).toBe(0);
});

for (const module of ['cpu', 'memory'] as const) {
  test(`${module} Learn Mode runs real WASM and supports playback`, async ({
    page,
  }) => {
    const wasm: string[] = [];
    const workers: string[] = [];
    page.context().on('response', (response) => {
      if (response.url().endsWith('.wasm')) wasm.push(response.url());
    });
    page.on('worker', (worker) => workers.push(worker.url()));
    await page.goto(`./#/${module}`);
    await page.getByLabel('Theme', { exact: true }).selectOption('dark');
    await page.reload();
    await expect(page.getByLabel('Theme', { exact: true })).toHaveValue('dark');
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await button(page, 'Run simulation').click();
    await revealLabDetails(page, true);
    await expect(
      page.getByText('Simulation complete. Results are available below.', {
        exact: true,
      }),
    ).toBeVisible();
    const metrics = page.getByRole('region', {
      name:
        module === 'cpu' ? 'Completed-run metrics' : 'Completed-run results',
      exact: true,
    });
    const label = module === 'cpu' ? 'Total duration' : 'Faults';
    await expect(
      metrics
        .locator('dl')
        .filter({ has: page.getByText(label, { exact: true }) })
        .locator('dd'),
    ).toHaveText(module === 'cpu' ? '8 simulated ticks' : '5');
    await button(
      page,
      module === 'cpu' ? 'Next event' : 'Next reference',
    ).click();
    await expect(
      page.getByLabel(
        module === 'cpu'
          ? 'Event navigation announcement'
          : 'Reference navigation announcement',
      ),
    ).toContainText(module === 'cpu' ? 'Event 1' : 'Reference 0');
    await button(page, 'Play').click();
    await expect(button(page, 'Pause')).toBeVisible();
    await button(page, 'Pause').click();
    await button(page, 'Reset').click();
    await expect(
      page.getByLabel(
        module === 'cpu'
          ? 'Event navigation announcement'
          : 'Reference navigation announcement',
      ),
    ).toContainText('Initial state');
    expect(wasm).toHaveLength(1);
    expect(workers).toHaveLength(1);
  });

  test(`${module} comparison, generated workload and small sweep`, async ({
    page,
  }) => {
    await page.goto('./#/experiments');
    await page.getByLabel('Experiment module').selectOption(module);
    await button(page, 'Compare algorithms').click();
    await complete(page);
    const comparison = page.getByRole('table', {
      name:
        module === 'cpu'
          ? 'CPU algorithm comparison'
          : 'Page replacement algorithm comparison',
      exact: true,
    });
    await expect(comparison.locator('tbody tr')).toHaveCount(2);
    await expect(comparison.locator('tbody tr').first()).toContainText(
      'completed',
    );
    await page.getByLabel('Workload source').selectOption('generated');
    await revealLabDetails(page);
    await page.getByLabel('Seed', { exact: true }).fill('42');
    await page
      .getByLabel(module === 'cpu' ? 'Process count' : 'Reference count', {
        exact: true,
      })
      .fill('12');
    await button(page, 'Generate workload').click();
    await expect(button(page, 'Compare algorithms')).toBeEnabled();
    await button(page, 'Compare algorithms').click();
    await complete(page);
    const generated: ExperimentExport = JSON.parse(
      await download(page, 'JSON'),
    );
    expect(generated.inputMode).toBe('generated');
    expect(generated.generation?.generatorVersion).toBeTruthy();
    expect(generated.module).toBe(module);
    await revealLabDetails(page);
    await page.getByLabel('Experiment type').selectOption('sweep');
    await page.getByLabel('Sweep start').fill('1');
    await page.getByLabel('Sweep end').fill('2');
    await page.getByLabel('Sweep step').fill('1');
    await button(page, 'Run sweep').click();
    await complete(page);
    const sweep: ExperimentExport = JSON.parse(await download(page, 'JSON'));
    expect(sweep.status).toBe('success');
    expect(sweep.experimentType).toBe('sweep');
    expect(sweep.jobs).toHaveLength(4);
    expect(sweep.jobs.every((job) => job.result.status === 'completed')).toBe(
      true,
    );
  });
}

test('real progress can be cancelled before a fresh successful comparison', async ({
  page,
}) => {
  await page.goto('./#/experiments');
  await page.getByLabel('Experiment module').selectOption('memory');
  await page.getByLabel('Workload source').selectOption('generated');
  await revealLabDetails(page);
  await page.getByLabel('Seed', { exact: true }).fill('42');
  await page.getByLabel('Reference count', { exact: true }).fill('40000');
  await button(page, 'Generate workload').click();
  await expect(button(page, 'Compare algorithms')).toBeEnabled();
  await button(page, 'Compare algorithms').click();
  await expect(page.getByLabel('Execution progress')).toContainText(
    /references completed/,
  );
  await button(page, 'Cancel comparison').click();
  await expect(
    page.getByRole('status').filter({ hasText: 'Comparison cancelled.' }),
  ).toBeVisible();
  await expect(button(page, 'Compare algorithms')).toBeEnabled();
  await page.getByLabel('Reference count', { exact: true }).fill('12');
  await button(page, 'Generate workload').click();
  await expect(button(page, 'Compare algorithms')).toBeEnabled();
  await button(page, 'Compare algorithms').click();
  await complete(page);
});

test('save, reload, restore, JSON and CSV stay local to this origin', async ({
  page,
}) => {
  await page.goto('./#/experiments');
  await button(page, 'Compare algorithms').click();
  await complete(page);
  await page.getByLabel('Experiment name').fill('Static hosting study');
  const original: ExperimentExport = JSON.parse(await download(page, 'JSON'));
  const csv = await download(page, 'CSV');
  expect(csv).toContain(',fcfs,completed,');
  expect(csv).toContain(',sjf,completed,');
  expect(csv.trim().split(/\r?\n/)).toHaveLength(3);
  await button(page, 'Save experiment').click();
  await expect(
    page.getByText('Saved “Static hosting study” locally.', { exact: false }),
  ).toBeVisible();
  await page.reload();
  await page
    .getByRole('link', { name: 'Saved Experiments', exact: true })
    .click();
  await page.reload();
  await button(page, 'Open Static hosting study').click();
  await expect(
    page.getByText('Saved results:', { exact: false }),
  ).toBeVisible();
  const restored: ExperimentExport = JSON.parse(await download(page, 'JSON'));
  expect(restored.workload).toEqual(original.workload);
  expect(restored.jobs).toEqual(original.jobs);
  expect(restored.configuration).toEqual(original.configuration);
});

import { revealLabDetails } from './disclosures';
import { navigateTo } from './navigation';
import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import type { Page, TestInfo } from '@playwright/test';
import type { ExperimentExport } from '../../src/exports/serialize';
import { formatMetric } from '../../src/components/metric-format';
import { parseCsv } from '../fixtures/csv';

async function download(
  page: Page,
  info: TestInfo,
  format: 'JSON' | 'CSV',
  keyboard = false,
) {
  const button = page.getByRole('button', {
    name: `Export ${format}`,
    exact: true,
  });
  const promised = page.waitForEvent('download');
  if (keyboard) {
    await button.focus();
    await expect(button).toBeFocused();
    await page.keyboard.press('Enter');
  } else await button.click();
  const file = await promised;
  expect(file.suggestedFilename()).toMatch(
    new RegExp(`^kernellab-(cpu|memory)-.+\\.${format.toLowerCase()}$`),
  );
  const path = info.outputPath(`${Date.now()}-${file.suggestedFilename()}`);
  await file.saveAs(path);
  expect(await file.failure()).toBeNull();
  return readFileSync(path, 'utf8');
}
function withoutTime(data: ExperimentExport) {
  const { exportedAt, ...rest } = data;
  expect(Date.parse(exportedAt)).toBeGreaterThan(0);
  return rest;
}
async function clean(page: Page) {
  await page.evaluate(
    () =>
      new Promise<void>((resolve, reject) => {
        const r = indexedDB.deleteDatabase('kernellab-experiments');
        r.onsuccess = () => resolve();
        r.onerror = () => reject(r.error);
        r.onblocked = () => reject(new Error('Test connection still open'));
      }),
  );
}
test.afterEach(async ({ page }) => clean(page));
for (const [module, sweep, theme, width] of [
  ['cpu', false, 'light', 375],
  ['cpu', true, 'dark', 1280],
  ['memory', false, 'dark', 375],
  ['memory', true, 'light', 1280],
] as const) {
  test(`seeded ${module} ${sweep ? 'sweep' : 'comparison'} exports reproduce across saving restoration and rerun`, async ({
    page,
  }, info) => {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    const requests: string[] = [];
    page.on('request', (r) => {
      if (r.method() !== 'GET') requests.push(r.method());
    });
    await page.setViewportSize({ width, height: 850 });
    await page.goto('./#/experiments');
    await page.getByLabel('Theme', { exact: true }).selectOption(theme);
    await page.getByLabel('Experiment module').selectOption(module);
    if (sweep) {
      await revealLabDetails(page);
      await page.getByLabel('Experiment type').selectOption('sweep');
    }
    await page.getByLabel('Workload source').selectOption('generated');
    await revealLabDetails(page);
    await page.getByLabel('Seed', { exact: true }).fill('12345');
    await page
      .getByLabel(module === 'cpu' ? 'Process count' : 'Reference count', {
        exact: true,
      })
      .fill('12');
    await page.getByRole('button', { name: 'Generate workload' }).click();
    const run = page.getByRole('button', {
      name: sweep ? 'Run sweep' : 'Compare algorithms',
      exact: true,
    });
    await expect(run).toBeEnabled();
    await run.click();
    await expect(page.getByLabel('Experiment name')).toBeVisible();
    await page.getByLabel('Experiment name').fill('Seeded study');
    const original: ExperimentExport = JSON.parse(
      await download(page, info, 'JSON', true),
    );
    expect(original.status).toBe('success');
    expect(original.module).toBe(module);
    expect(original.inputMode).toBe('generated');
    expect(original.generation?.config).toHaveProperty('seed', 12345);
    expect(original.generation?.generatorVersion).toBeTruthy();
    expect(
      'processes' in original.workload
        ? original.workload.processes
        : original.workload.references,
    ).toHaveLength(12);
    expect(
      original.jobs.every((job) => job.result.status === 'completed'),
    ).toBe(true);
    const table = page.getByRole('table', {
      name:
        module === 'cpu'
          ? sweep
            ? 'CPU parameter sweep results'
            : 'CPU algorithm comparison'
          : sweep
            ? 'Memory parameter sweep results'
            : 'Page replacement algorithm comparison',
      exact: true,
    });
    const originalTable = await table.innerText();
    const [headers, ...rows] = parseCsv(await download(page, info, 'CSV'));
    expect(rows).toHaveLength(original.jobs.length);
    for (const [index, job] of original.jobs.entries()) {
      const row = Object.fromEntries(
        headers.map((header, column) => [header, rows[index][column]]),
      );
      expect(row.policy).toBe(job.result.policy);
      expect(row.job_status).toBe('completed');
      expect(row.seed).toBe('12345');
      if (module === 'cpu') {
        expect(Number(row.mean_waiting_ticks)).toBe(
          job.result.cpu!.waiting.mean,
        );
        expect(Number(row.throughput_processes_per_tick)).toBe(
          job.result.cpu!.throughput,
        );
        await expect(table.locator('tbody tr').nth(index)).toContainText(
          formatMetric(job.result.cpu!.waiting.mean, { format: 'ticks' }),
        );
      } else {
        expect(Number(row.faults)).toBe(job.result.memory!.faults);
        expect(Number(row.fault_rate_fraction)).toBe(
          job.result.memory!.faultRate,
        );
        await expect(table.locator('tbody tr').nth(index)).toContainText(
          formatMetric(job.result.memory!.faultRate, { format: 'percentage' }),
        );
      }
    }
    await page
      .getByRole('button', { name: 'Save experiment', exact: true })
      .click();
    await expect(
      page.getByText('Saved “Seeded study” locally.', { exact: false }),
    ).toBeVisible();
    await page.reload();
    await navigateTo(page, 'Saved Experiments');
    await page
      .getByRole('button', { name: 'Open Seeded study', exact: true })
      .click();
    await expect(
      page.getByText('Saved results:', { exact: false }),
    ).toBeVisible();
    const restored: ExperimentExport = JSON.parse(
      await download(page, info, 'JSON'),
    );
    expect(withoutTime(restored)).toEqual(withoutTime(original));
    expect(await table.innerText()).toBe(originalTable);
    await run.click();
    await expect(page.getByLabel('Experiment name')).toBeVisible();
    await page.getByLabel('Experiment name').fill('Seeded study');
    const rerun: ExperimentExport = JSON.parse(
      await download(page, info, 'JSON'),
    );
    expect(withoutTime(rerun)).toEqual(withoutTime(original));
    expect(await table.innerText()).toBe(originalTable);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    await page
      .getByRole('button', { name: 'Export CSV' })
      .scrollIntoViewIfNeeded();
    await page.screenshot({
      path: info.outputPath('export-controls.png'),
      fullPage: true,
    });
    expect(requests).toEqual([]);
    expect(errors).toEqual([]);
  });
}
test('cancelled sweep downloads retain incomplete jobs and a fresh comparison has no stale results', async ({
  page,
}, info) => {
  await page.goto('./#/experiments');
  await page.getByLabel('Experiment module').selectOption('memory');
  await revealLabDetails(page);
  await page.getByLabel('Experiment type').selectOption('sweep');
  await page.getByLabel('Workload source').selectOption('generated');
  await revealLabDetails(page);
  await page.getByLabel('Reference count', { exact: true }).fill('40000');
  await page.getByRole('button', { name: 'Generate workload' }).click();
  await expect(page.getByRole('button', { name: 'Run sweep' })).toBeEnabled();
  await page.getByRole('button', { name: 'Run sweep' }).click();
  await expect(page.getByLabel('Execution progress')).toContainText(
    /references completed/,
  );
  await expect(
    page.getByRole('button', { name: 'Export JSON' }),
  ).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Export CSV' })).toBeDisabled();
  await page.getByRole('button', { name: 'Cancel sweep', exact: true }).click();
  await expect(page.getByLabel('Experiment name')).toBeVisible();
  const cancelled: ExperimentExport = JSON.parse(
    await download(page, info, 'JSON'),
  );
  expect(cancelled.status).toBe('cancelled');
  expect(cancelled.jobs.some((j) => j.result.status === 'cancelled')).toBe(
    true,
  );
  expect(cancelled.jobs.some((j) => j.result.status === 'not run')).toBe(true);
  const [headers, ...rows] = parseCsv(await download(page, info, 'CSV'));
  expect(rows).toHaveLength(cancelled.jobs.length);
  for (const row of rows)
    if (row[headers.indexOf('job_status')] !== 'completed')
      expect(row[headers.indexOf('fault_rate_fraction')]).toBe('');
  await revealLabDetails(page);
  await page.getByLabel('Experiment type').selectOption('single');
  await page.getByLabel('Reference count', { exact: true }).fill('20');
  await expect(
    page.getByRole('button', { name: 'Export JSON' }),
  ).not.toBeVisible();
  await page.getByRole('button', { name: 'Generate workload' }).click();
  const run = page.getByRole('button', {
    name: 'Compare algorithms',
    exact: true,
  });
  await expect(run).toBeEnabled();
  await run.click();
  await expect(page.getByLabel('Experiment name')).toBeVisible();
  const fresh: ExperimentExport = JSON.parse(
    await download(page, info, 'JSON'),
  );
  expect(fresh.status).toBe('success');
  expect(fresh.experimentType).toBe('single');
  expect(fresh.sweep).toBeUndefined();
  expect(
    'references' in fresh.workload && fresh.workload.references,
  ).toHaveLength(20);
  expect(fresh.jobs).toHaveLength(2);
  expect(
    fresh.jobs.every(
      (j) =>
        j.result.status === 'completed' &&
        j.result.memory?.processedReferences === 20,
    ),
  ).toBe(true);
});
test('expected engine error exports remain explicit and a fresh run recovers without stale settings', async ({
  page,
}, info) => {
  await page.goto('./#/experiments');
  await page.getByLabel('SJF', { exact: true }).uncheck();
  await page.getByLabel('Round Robin', { exact: true }).check();
  await page.getByLabel('Time quantum', { exact: true }).fill('0');
  await page
    .getByRole('button', { name: 'Compare algorithms', exact: true })
    .click();
  await expect(page.getByLabel('Experiment name')).toBeVisible();
  const name = '=Recovered, "α" study';
  await page.getByLabel('Experiment name').fill(name);
  const failed: ExperimentExport = JSON.parse(
    await download(page, info, 'JSON'),
  );
  expect(failed.name).toBe(name);
  expect(failed.status).toBe('partial failure');
  expect(failed.jobs[0].result.status).toBe('completed');
  expect(failed.jobs[1].result.status).toBe('failed');
  expect(failed.jobs[1].result.error).toContain('Invalid input');
  const [headers, ...rows] = parseCsv(await download(page, info, 'CSV'));
  expect(rows[1][headers.indexOf('name')]).toBe(`'${name}`);
  expect(rows[1][headers.indexOf('mean_waiting_ticks')]).toBe('');
  await page.getByLabel('Time quantum', { exact: true }).fill('2');
  await page
    .getByRole('button', { name: 'Compare algorithms', exact: true })
    .click();
  await expect(page.getByLabel('Experiment name')).toBeVisible();
  const fresh: ExperimentExport = JSON.parse(
    await download(page, info, 'JSON'),
  );
  expect(fresh.status).toBe('success');
  expect(
    fresh.jobs.every((j) => j.result.status === 'completed' && !j.result.error),
  ).toBe(true);
  expect(fresh.jobs[1].input.algorithm).toEqual({
    type: 'roundRobin',
    timeQuantum: 2,
  });
});

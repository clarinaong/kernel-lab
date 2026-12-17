import { revealLabDetails } from './disclosures';
import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { formatMetric } from '../../src/components/metric-format';

function clientEntry(baseURL: string) {
  const manifest = JSON.parse(
    readFileSync(
      new URL('../../dist/.vite/manifest.json', import.meta.url),
      'utf8',
    ),
  ) as Record<string, { file: string }>;
  return new URL(manifest['src/validation/client.ts'].file, baseURL).href;
}
async function cpuExpected(
  page: Page,
  baseURL: string,
  parameter: 'quantum' | 'overhead',
) {
  return page.evaluate(
    async ({ url, parameter }) => {
      const {
        ValidationWorkerClient,
      }: typeof import('../../src/validation/client') = await import(url);
      const client = new ValidationWorkerClient();
      try {
        const results = [];
        for (const value of parameter === 'quantum' ? [1, 2, 3] : [0, 2, 4]) {
          for (const policy of parameter === 'quantum'
            ? (['roundRobin'] as const)
            : (['fcfs', 'sjf'] as const)) {
            const response = await client.executeCpu(
              {
                processes: [
                  { id: 'P1', arrivalTime: 0, cpuBurst: 5 },
                  { id: 'P2', arrivalTime: 0, cpuBurst: 3 },
                  { id: 'P3', arrivalTime: 0, cpuBurst: 1 },
                ],
                contextSwitchOverhead: parameter === 'overhead' ? value : 1,
                algorithm:
                  policy === 'roundRobin'
                    ? { type: 'roundRobin', timeQuantum: value }
                    : { type: policy },
              },
              { outputMode: 'summary' },
            );
            if (response.status !== 'completed')
              throw new Error('Expected engine result');
            results.push({
              value,
              policy,
              metrics: response.result.aggregates,
            });
          }
        }
        return results;
      } finally {
        client.dispose();
      }
    },
    { url: clientEntry(baseURL), parameter },
  );
}
async function range(page: Page, start: string, end: string, step: string) {
  await page.getByLabel('Sweep start').fill(start);
  await page.getByLabel('Sweep end').fill(end);
  await page.getByLabel('Sweep step').fill(step);
}

for (const theme of ['light', 'dark']) {
  test(`quantum, overhead and FIFO anomaly sweeps use real WASM: ${theme}`, async ({
    page,
    baseURL,
  }, testInfo) => {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.setViewportSize({
      width: theme === 'light' ? 375 : 1280,
      height: 1000,
    });
    await page.goto('./#/experiments');
    await page.getByLabel('Theme', { exact: true }).selectOption(theme);
    await revealLabDetails(page);
    await page.getByLabel('Experiment type').selectOption('sweep');
    await page.getByLabel('Sweep parameter').selectOption('quantum');
    await range(page, '1', '3', '1');
    await revealLabDetails(page);
    await page.getByLabel('Context-switch overhead').fill('1');
    for (const [index, burst] of [5, 3, 1].entries()) {
      const process = page.getByRole('group', {
        name: `Process ${index + 1}`,
        exact: true,
      });
      await process.getByLabel('Arrival time').fill('0');
      await process.getByLabel('CPU burst').fill(String(burst));
    }
    await expect(page.getByText('Values (3): 1, 2, 3')).toBeVisible();
    await expect(
      page.getByText('Total jobs: 3 (3 values × 1 algorithm).'),
    ).toBeVisible();
    await page.getByLabel('Sweep start').focus();
    await page.keyboard.press('Tab');
    await expect(page.getByLabel('Sweep end')).toBeFocused();
    const run = page.getByRole('button', { name: 'Run sweep' });
    await run.focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('status')).toHaveText(
      'Sweep complete. All jobs succeeded.',
    );
    const expected = await cpuExpected(page, baseURL!, 'quantum');
    const cpuTable = page.getByRole('table', {
      name: 'CPU parameter sweep results',
      exact: true,
    });
    await expect(cpuTable.locator('tbody tr')).toHaveCount(3);
    const chart = page.locator('figure');
    await expect(chart.getByRole('application')).toBeVisible();
    await chart.getByText('View data', { exact: false }).click();
    for (const [index, result] of expected.entries()) {
      const cells = cpuTable.locator('tbody tr').nth(index).getByRole('cell');
      await expect(cells.nth(0)).toHaveText(String(result.value));
      await expect(cells.nth(2)).toHaveText(
        formatMetric(result.metrics.waiting.mean, { format: 'ticks' }),
      );
      await expect(
        chart
          .getByRole('table')
          .locator('tbody tr')
          .nth(index)
          .getByRole('cell'),
      ).toHaveText(
        formatMetric(result.metrics.waiting.mean, { format: 'ticks' }),
      );
    }
    await page.getByLabel('Sweep chart metric').selectOption('response');
    for (const [index, result] of expected.entries())
      await expect(
        chart
          .getByRole('table')
          .locator('tbody tr')
          .nth(index)
          .getByRole('cell'),
      ).toHaveText(
        formatMetric(result.metrics.response.mean, { format: 'ticks' }),
      );
    await page.getByLabel('Sweep chart metric').selectOption('utilization');
    for (const [index, result] of expected.entries())
      await expect(
        chart
          .getByRole('table')
          .locator('tbody tr')
          .nth(index)
          .getByRole('cell'),
      ).toHaveText(
        formatMetric(result.metrics.cpuUtilization, { format: 'percentage' }),
      );
    await page
      .getByText('Sweep workload and fixed settings snapshot', { exact: true })
      .click();
    await expect(
      page.getByText('Context-switch overhead: 1 simulated ticks per switch.'),
    ).toBeVisible();
    await expect(page.getByText('Round Robin: quantum is swept')).toBeVisible();
    await page.screenshot({
      path: testInfo.outputPath('quantum-sweep.png'),
      fullPage: true,
    });

    await page.getByLabel('Sweep parameter').selectOption('overhead');
    await range(page, '0', '4', '2');
    await expect(page.getByLabel('FCFS', { exact: true })).toBeChecked();
    await expect(page.getByLabel('SJF', { exact: true })).toBeChecked();
    await run.click();
    await expect(page.getByRole('status')).toHaveText(
      'Sweep complete. All jobs succeeded.',
    );
    const overhead = await cpuExpected(page, baseURL!, 'overhead');
    await expect(cpuTable.locator('tbody tr')).toHaveCount(6);
    for (const [index, result] of overhead.entries()) {
      const cells = cpuTable.locator('tbody tr').nth(index).getByRole('cell');
      await expect(cells.nth(0)).toHaveText(String(result.value));
      await expect(cells.nth(9)).toHaveText(
        formatMetric(result.metrics.contextSwitchTime, { format: 'ticks' }),
      );
    }
    for (const [index, time] of [0, 0, 4, 4, 8, 8].entries())
      await expect(
        cpuTable.locator('tbody tr').nth(index).getByRole('cell').nth(9),
      ).toHaveText(String(time));
    await chart.getByText('View data', { exact: false }).click();
    for (let index = 0; index < 3; index++)
      for (let policy = 0; policy < 2; policy++)
        await expect(
          chart
            .getByRole('table')
            .locator('tbody tr')
            .nth(index)
            .getByRole('cell')
            .nth(policy),
        ).toHaveText(
          formatMetric(overhead[index * 2 + policy].metrics.waiting.mean, {
            format: 'ticks',
          }),
        );
    await page.screenshot({
      path: testInfo.outputPath('overhead-sweep.png'),
      fullPage: true,
    });

    await page.getByLabel('Experiment module').selectOption('memory');
    await revealLabDetails(page);
    await page.getByLabel('Experiment type').selectOption('sweep');
    await range(page, '3', '4', '1');
    await page.getByLabel('LRU', { exact: true }).uncheck();
    await page
      .getByLabel('Reference string')
      .fill('1, 2, 3, 4, 1, 2, 5, 1, 2, 3, 4, 5');
    await run.click();
    await expect(page.getByRole('status')).toHaveText(
      'Sweep complete. All jobs succeeded.',
    );
    const memory = page.getByRole('table', {
      name: 'Memory parameter sweep results',
      exact: true,
    });
    for (const [index, faults] of [9, 10].entries()) {
      const cells = memory.locator('tbody tr').nth(index).getByRole('cell');
      await expect(cells.nth(0)).toHaveText(String(index + 3));
      await expect(cells.nth(4)).toHaveText(String(faults));
    }
    await chart.getByText('View data', { exact: false }).click();
    await expect(
      chart.getByRole('row', { name: '3 75%', exact: true }),
    ).toBeVisible();
    await expect(
      chart.getByRole('row', { name: '4 83.33%', exact: true }),
    ).toBeVisible();
    await expect(chart.getByRole('application')).toBeVisible();
    await page
      .getByText('Sweep workload and fixed settings snapshot', { exact: true })
      .click();
    await expect(page.getByText('Frame count is swept.')).toBeVisible();
    if (theme === 'light') {
      await memory.locator('..').focus();
      await expect(memory.locator('..')).toBeFocused();
      await page.keyboard.press('ArrowRight');
    }
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    await page.screenshot({
      path: testInfo.outputPath('fifo-frame-sweep.png'),
      fullPage: true,
    });
    expect(errors).toEqual([]);
  });
}

test('cancel a real sweep, retain not-run rows and run a fresh sweep without reloading', async ({
  page,
}) => {
  const workers: string[] = [];
  page.on('worker', (worker) => workers.push(worker.url()));
  await page.goto('./#/experiments');
  await page.getByLabel('Experiment module').selectOption('memory');
  await revealLabDetails(page);
  await page.getByLabel('Experiment type').selectOption('sweep');
  await page.getByLabel('Workload source').selectOption('generated');
  await revealLabDetails(page);
  await page.getByLabel('Reference count').fill('40000');
  await page.getByLabel('LRU', { exact: true }).uncheck();
  await range(page, '3', '4', '1');
  await page.getByRole('button', { name: 'Generate workload' }).click();
  const run = page.getByRole('button', { name: 'Run sweep' });
  await expect(run).toBeEnabled();
  await run.click();
  await expect(page.getByLabel('Execution progress')).toContainText(
    /references completed/,
  );
  await expect(
    page.getByText('Current algorithm: FIFO · Frame count: 3 frames'),
  ).toBeVisible();
  const cancel = page.getByRole('button', { name: 'Cancel sweep' });
  await cancel.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('status')).toHaveText(
    'Sweep cancelled. Completed results belong to an incomplete sweep.',
  );
  await expect(
    page.getByRole('button', { name: 'Cancelled', exact: true }),
  ).toBeFocused();
  const table = page.getByRole('table', {
    name: 'Memory parameter sweep results',
    exact: true,
  });
  await expect(table.locator('tbody tr').nth(0)).toContainText('cancelled');
  await expect(table.locator('tbody tr').nth(1)).toContainText('not run');
  const chart = page.locator('figure');
  await chart.getByText('View data', { exact: false }).click();
  await expect(
    chart.getByRole('table').getByText('Not available', { exact: true }),
  ).toHaveCount(2);
  await page.getByLabel('Reference count').fill('20');
  await page.getByRole('button', { name: 'Generate workload' }).click();
  await expect(run).toBeEnabled();
  await run.click();
  await expect(page.getByRole('status')).toHaveText(
    'Sweep complete. All jobs succeeded.',
  );
  expect(workers).toHaveLength(1);
});

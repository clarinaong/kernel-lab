import { revealLabDetails } from './disclosures';
import { expect, test } from '@playwright/test';

for (const theme of ['light', 'dark']) {
  for (const width of [375, 1280]) {
    test(`comparisons use real WASM: ${theme}, ${width}px`, async ({
      page,
    }, testInfo) => {
      const wasm: number[] = [];
      const errors: string[] = [];
      page.on('response', (response) => {
        if (response.url().endsWith('.wasm')) wasm.push(response.status());
      });
      page.on('pageerror', (error) => errors.push(error.message));
      await page.setViewportSize({ width, height: 1000 });
      await page.goto('./#/experiments');
      await page.getByLabel('Theme', { exact: true }).selectOption(theme);
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
      const module = page.getByLabel('Experiment module');
      await module.focus();
      await page.keyboard.press('Tab');
      await expect(
        page.getByText('Parameter sweeps', { exact: true }),
      ).toBeFocused();
      await page.keyboard.press('Tab');
      await expect(page.getByLabel('Workload source')).toBeFocused();
      await page.keyboard.press('Tab');
      await expect(page.getByLabel('FCFS', { exact: true })).toBeFocused();
      await page.keyboard.press('Space');
      await page.getByRole('button', { name: 'Compare algorithms' }).click();
      await expect(page.getByRole('alert')).toHaveText(
        'Select at least two algorithms.',
      );
      await page.getByLabel('FCFS', { exact: true }).check();
      for (const [index, burst] of [12, 1, 1].entries()) {
        const process = page.getByRole('group', {
          name: `Process ${index + 1}`,
          exact: true,
        });
        await process.getByLabel('Arrival time').fill('0');
        await process.getByLabel('CPU burst').fill(String(burst));
      }
      const run = page.getByRole('button', { name: 'Compare algorithms' });
      await run.focus();
      await page.keyboard.press('Enter');
      await expect(page.getByRole('status')).toHaveText(
        'Comparison complete. All algorithms succeeded.',
      );
      const table = page.getByRole('table', {
        name: 'CPU algorithm comparison',
        exact: true,
      });
      await expect(
        table
          .getByRole('row', { name: /^FCFS / })
          .getByRole('cell')
          .nth(1),
      ).toHaveText('8.33');
      await expect(
        table.getByRole('row', { name: /^SJF / }).getByRole('cell').nth(1),
      ).toHaveText('1');
      const chart = page.locator('figure').filter({
        has: page.getByRole('heading', {
          name: 'Mean waiting time',
          exact: true,
        }),
      });
      await expect(chart.getByRole('application')).toBeVisible();
      await chart.getByText('View data', { exact: false }).click();
      await expect(
        chart.getByRole('row', { name: 'FCFS 8.33', exact: true }),
      ).toBeVisible();
      await expect(
        chart.getByRole('row', { name: 'SJF 1', exact: true }),
      ).toBeVisible();
      await page.getByText('Comparison workload and settings snapshot').click();
      await expect(
        page
          .getByRole('table', { name: 'Shared processes in input order' })
          .getByRole('row', { name: 'P1 0 12', exact: true }),
      ).toBeVisible();
      if (width === 375) {
        await table.locator('..').focus();
        await expect(table.locator('..')).toBeFocused();
        await page.keyboard.press('ArrowRight');
      }
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);
      await page.screenshot({
        path: testInfo.outputPath('cpu-comparison.png'),
        fullPage: true,
      });
      await module.selectOption('memory');
      await expect(page.getByLabel('Number of page frames')).toHaveValue('3');
      await expect(page.getByLabel('Reference string')).toHaveValue(
        '1, 2, 3, 1, 4, 2, 5',
      );
      await run.click();
      await expect(page.getByRole('status')).toHaveText(
        'Comparison complete. All algorithms succeeded.',
      );
      const memoryTable = page.getByRole('table', {
        name: 'Page replacement algorithm comparison',
        exact: true,
      });
      await expect(
        memoryTable
          .getByRole('row', { name: /^FIFO / })
          .getByRole('cell')
          .nth(3),
      ).toHaveText('5');
      await expect(
        memoryTable
          .getByRole('row', { name: /^LRU / })
          .getByRole('cell')
          .nth(3),
      ).toHaveText('6');
      const memoryChart = page.locator('figure');
      await expect(memoryChart.getByRole('application')).toBeVisible();
      await memoryChart.getByText('View data', { exact: false }).click();
      await expect(
        memoryChart.getByRole('row', { name: 'FIFO 5', exact: true }),
      ).toBeVisible();
      await expect(
        memoryChart.getByRole('row', { name: 'LRU 6', exact: true }),
      ).toBeVisible();
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);
      await page.screenshot({
        path: testInfo.outputPath('memory-comparison.png'),
        fullPage: true,
      });
      await module.selectOption('cpu');
      await expect(table).toBeVisible();
      await revealLabDetails(page);
      await page.getByLabel('Context-switch overhead').fill('1');
      await expect(table).toHaveCount(0);
      expect(wasm).toEqual([200]);
      expect(errors).toEqual([]);
    });
  }
}

test('empty workloads keep engine metrics and absent CPU averages', async ({
  page,
}) => {
  await page.goto('./#/experiments');
  for (let i = 3; i > 0; i--)
    await page
      .getByRole('button', { name: `Remove process ${i}`, exact: true })
      .click();
  await page.getByRole('button', { name: 'Compare algorithms' }).click();
  await expect(page.getByRole('status')).toHaveText(
    'Comparison complete. All algorithms succeeded.',
  );
  const table = page.getByRole('table', {
    name: 'CPU algorithm comparison',
    exact: true,
  });
  await expect(
    table
      .getByRole('row', { name: /^FCFS / })
      .getByText('Not available', { exact: true }),
  ).toHaveCount(4);
  await page.getByLabel('Experiment module').selectOption('memory');
  await page.getByLabel('Reference string').fill('');
  await page.getByRole('button', { name: 'Compare algorithms' }).click();
  await expect(page.getByRole('status')).toHaveText(
    'Comparison complete. All algorithms succeeded.',
  );
  const memory = page.getByRole('table', {
    name: 'Page replacement algorithm comparison',
    exact: true,
  });
  await expect(
    memory
      .getByRole('row', { name: /^FIFO / })
      .getByRole('cell')
      .nth(3),
  ).toHaveText('0');
});

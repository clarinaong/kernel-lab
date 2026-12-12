import { expect, test } from '@playwright/test';

for (const theme of ['light', 'dark']) {
  for (const width of [375, 1280]) {
    test(`CPU sample executes through WASM with keyboard controls: ${theme}, ${width}px`, async ({
      page,
    }) => {
      const workers: string[] = [];
      const wasm: number[] = [];
      const errors: string[] = [];
      page.on('worker', (worker) => workers.push(worker.url()));
      page.on('response', (response) => {
        if (response.url().endsWith('.wasm')) wasm.push(response.status());
      });
      page.on('pageerror', (error) => errors.push(error.message));
      await page.setViewportSize({ width, height: 1000 });
      await page.goto('./#/cpu');
      await page.getByLabel('Theme', { exact: true }).selectOption(theme);
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
      await expect(
        page.getByRole('heading', { name: 'Ready to run' }),
      ).toBeVisible();
      await expect(page.getByRole('table')).toHaveCount(0);
      expect(workers).toHaveLength(0);
      const algorithm = page.getByLabel('Scheduling algorithm');
      await algorithm.selectOption('sjf');
      await expect(algorithm).toHaveValue('sjf');
      await algorithm.selectOption('fcfs');
      await expect(algorithm).toHaveValue('fcfs');
      const first = page.getByRole('group', { name: 'Process 1', exact: true });
      await first.getByLabel('Identifier', { exact: true }).focus();
      await page.keyboard.press('Tab');
      await expect(first.getByLabel('Arrival time')).toBeFocused();
      await page.keyboard.press('Tab');
      await expect(first.getByLabel('CPU burst')).toBeFocused();
      const run = page.getByRole('button', { name: 'Run simulation' });
      await run.focus();
      await expect(run).toBeFocused();
      await page.keyboard.press('Enter');
      const results = page.getByRole('region', { name: 'Simulation results' });
      await expect(results).toBeVisible();
      await expect(page.getByRole('status')).toHaveText(
        'Simulation complete. Results are available below.',
      );
      const expected = {
        'Completed processes': '3',
        'Total duration': '8',
        'Busy time': '8',
        'Idle time': '0',
        'Context-switch time': '0',
        'Context switches': '2',
        'CPU utilization': '100%',
        Throughput: '0.38',
        'Mean waiting time': '3',
        'Median waiting time': '4',
        '95th percentile waiting time': '5',
        'Mean turnaround time': '5.67',
        'Median turnaround time': '6',
        '95th percentile turnaround time': '6',
        'Mean response time': '3',
        'Median response time': '4',
        '95th percentile response time': '5',
      };
      for (const [label, value] of Object.entries(expected)) {
        const metric = results.locator('dl').filter({
          has: page.locator('dt').getByText(label, { exact: true }),
        });
        await expect(metric.locator('dd .numeric-data')).toHaveText(value);
      }
      const table = results.getByRole('table');
      await expect(table.getByRole('rowheader')).toHaveText(['P1', 'P2', 'P3']);
      for (const [index, values] of [
        ['5', '5', '0', '0'],
        ['7', '6', '4', '4'],
        ['8', '6', '5', '5'],
      ].entries()) {
        await expect(
          table
            .getByRole('row')
            .nth(index + 1)
            .getByRole('cell'),
        ).toHaveText(values);
      }
      await expect(
        results.getByText('All time values are simulated ticks.'),
      ).toBeVisible();
      expect(workers).toHaveLength(1);
      expect(wasm).toEqual([200]);
      expect(errors).toEqual([]);
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);
      await page.screenshot({
        path: `/private/tmp/kernellab-cpu-${theme}-${width}.png`,
        fullPage: true,
      });
      await page.getByLabel('Context-switch overhead').fill('1');
      await expect(page.getByRole('table')).toHaveCount(0);
      await expect(
        page.getByRole('heading', { name: 'Ready to run' }),
      ).toBeVisible();
    });
  }
}

test('Rust semantic errors are associated with controls and empty workloads execute successfully', async ({
  page,
}) => {
  await page.goto('./#/cpu');
  const first = page.getByRole('group', { name: 'Process 1', exact: true });
  await first.getByLabel('CPU burst').fill('');
  await page.getByRole('button', { name: 'Run simulation' }).click();
  await expect(first.getByLabel('CPU burst')).toHaveAttribute(
    'aria-invalid',
    'true',
  );
  await expect(page.getByRole('alert')).toContainText(
    'Check the marked fields',
  );
  await first.getByLabel('CPU burst').fill('0');
  await page.getByRole('button', { name: 'Run simulation' }).click();
  await expect(first.getByLabel('CPU burst')).toHaveAccessibleDescription(
    'Enter a whole number greater than zero.',
  );
  for (let count = 0; count < 3; count++)
    await page
      .getByRole('button', { name: 'Remove process 1', exact: true })
      .click();
  await page.getByRole('button', { name: 'Run simulation' }).click();
  await expect(page.getByText('No processes were submitted.')).toBeVisible();
  await expect(page.getByText('Not available', { exact: true })).toHaveCount(9);
});

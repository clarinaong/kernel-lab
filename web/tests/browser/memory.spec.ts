import { expect, test } from '@playwright/test';

for (const theme of ['light', 'dark']) {
  for (const width of [375, 1280]) {
    test(`page replacement configuration and native FIFO results: ${theme}, ${width}px`, async ({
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
      await page.goto('./#/memory');
      await page.getByLabel('Theme', { exact: true }).selectOption(theme);
      await expect(
        page.getByRole('heading', { name: 'Ready to run' }),
      ).toBeVisible();
      await expect(page.getByRole('table')).toHaveCount(0);
      expect(workers).toHaveLength(0);
      const algorithm = page.getByLabel('Replacement algorithm');
      const frames = page.getByLabel('Number of page frames');
      const references = page.getByLabel('Reference string');
      await expect(algorithm).toHaveValue('fifo');
      await expect(frames).toHaveValue('3');
      await expect(references).toHaveValue('1, 2, 3, 1, 4, 2, 5');
      for (const policy of ['lru', 'optimal', 'clock', 'fifo'])
        await algorithm.selectOption(policy);
      await algorithm.focus();
      await page.keyboard.press('Tab');
      await expect(frames).toBeFocused();
      await page.keyboard.press('Tab');
      await expect(references).toBeFocused();
      await expect(references).toHaveAccessibleDescription(/Page 0 is valid/);
      const run = page.getByRole('button', { name: 'Run simulation' });
      await run.focus();
      await page.keyboard.press('Enter');
      const results = page.getByRole('region', {
        name: 'Completed-run results',
      });
      await expect(results).toBeVisible();
      for (const [label, value] of Object.entries({
        References: '7',
        Hits: '2',
        Faults: '5',
        Evictions: '2',
        'Hit rate': '28.57%',
        'Fault rate': '71.43%',
      })) {
        await expect(
          results
            .locator('dl')
            .filter({
              has: page.locator('dt').getByText(label, { exact: true }),
            })
            .locator('dd .numeric-data'),
        ).toHaveText(value);
      }
      const table = results.getByRole('table', {
        name: 'Final occupied frames',
      });
      await expect(table.getByRole('rowheader')).toHaveText(['0', '1', '2']);
      await expect(table.getByRole('cell')).toHaveText(['4', '5', '3']);
      await expect(page.getByRole('status')).toHaveText(
        'Simulation complete. Results are available below.',
      );
      const inspection = page.getByRole('region', {
        name: 'Frame inspection',
        exact: true,
      });
      const inspectedFrames = inspection.getByRole('list', {
        name: 'Inspected frames',
      });
      await expect(
        inspectedFrames.getByText('Empty', { exact: true }),
      ).toHaveCount(3);
      const first = inspection.getByRole('button', {
        name: 'Reference 0, page 1: Fault',
        exact: true,
      });
      await first.focus();
      await page.keyboard.press('Enter');
      await expect(first).toBeFocused();
      await expect(first).toHaveAttribute('aria-pressed', 'true');
      await expect(
        inspectedFrames.getByText('Page 1', { exact: true }),
      ).toBeVisible();
      await inspection
        .getByRole('button', { name: 'Reference 3, page 1: Hit', exact: true })
        .click();
      await expect(
        inspection.getByText('Hit · Accessed frame 0.'),
      ).toBeVisible();
      await expect(inspection.getByText('No page was evicted.')).toBeVisible();
      await inspection
        .getByRole('button', {
          name: 'Reference 6, page 5: Fault',
          exact: true,
        })
        .click();
      await expect(inspectedFrames.getByRole('listitem')).toHaveText([
        'Frame 0Page 4',
        'Frame 1Page 5Accessed frame · Fault',
        'Frame 2Page 3',
      ]);
      for (const [label, value] of Object.entries({
        'Cumulative hits': '2',
        'Cumulative faults': '5',
        'Cumulative evictions': '2',
      })) {
        await expect(
          inspection
            .locator('dl')
            .filter({
              has: page.locator('dt').getByText(label, { exact: true }),
            })
            .locator('dd .numeric-data'),
        ).toHaveText(value);
      }
      await inspection
        .getByRole('button', {
          name: 'Reference 0, page 1: Fault',
          exact: true,
        })
        .click();
      await expect(
        inspectedFrames.getByText('Empty', { exact: true }),
      ).toHaveCount(2);
      await inspection
        .getByRole('button', { name: 'Inspect initial state', exact: true })
        .click();
      await expect(
        inspectedFrames.getByText('Empty', { exact: true }),
      ).toHaveCount(3);
      await inspection
        .getByRole('button', {
          name: 'Reference 4, page 4: Fault',
          exact: true,
        })
        .click();
      await expect(inspection.getByText('Evicted page: 1.')).toBeVisible();
      await expect(table.getByRole('cell')).toHaveText(['4', '5', '3']);
      await page.evaluate(async () => {
        window.scrollTo({ top: 0, behavior: 'instant' });
        await new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        );
      });
      await page.screenshot({
        path: `/private/tmp/kernellab-memory-inspection-${theme}-${width}.png`,
        fullPage: true,
      });
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);
      await references.fill('1,,2');
      await expect(results).toHaveCount(0);
      await expect(inspection).toHaveCount(0);
      await run.click();
      await expect(references).toHaveAttribute('aria-invalid', 'true');
      await expect(page.getByRole('alert')).toContainText(
        'Check the marked fields',
      );
      await expect(references).toHaveValue('1,,2');
      await references.fill('');
      await frames.fill('0');
      await run.click();
      await expect(frames).toHaveAccessibleDescription(
        'Enter a frame count greater than zero.',
      );
      await page.screenshot({
        path: `/private/tmp/kernellab-memory-error-${theme}-${width}.png`,
        fullPage: true,
      });
      await frames.fill('3');
      await run.click();
      await expect(results).toBeVisible();
      for (const label of [
        'References',
        'Hits',
        'Faults',
        'Evictions',
        'Hit rate',
        'Fault rate',
      ]) {
        await expect(
          results
            .locator('dl')
            .filter({
              has: page.locator('dt').getByText(label, { exact: true }),
            })
            .locator('dd .numeric-data'),
        ).toHaveText(label.includes('rate') ? '0%' : '0');
      }
      await expect(
        page.getByText(
          'No frames are occupied because no pages were referenced.',
        ),
      ).toBeVisible();
      await page.screenshot({
        path: `/private/tmp/kernellab-memory-empty-${theme}-${width}.png`,
        fullPage: true,
      });
      await expect(
        inspection.getByText(
          'This workload has no references. All frames are empty.',
        ),
      ).toBeVisible();
      await expect(
        inspectedFrames.getByText('Empty', { exact: true }),
      ).toHaveCount(3);
      await frames.fill('9007199254740991');
      await references.fill('0\n1, 0');
      await algorithm.selectOption('clock');
      await run.click();
      await expect(table.getByRole('rowheader')).toHaveText(['0', '1']);
      await expect(table.getByRole('cell')).toHaveText(['0', '1']);
      await expect(inspectedFrames.getByRole('listitem')).toHaveCount(12);
      await inspection
        .getByRole('button', {
          name: 'Reference 0, page 0: Fault',
          exact: true,
        })
        .click();
      await expect(
        inspectedFrames.getByText('Page 0', { exact: true }),
      ).toBeVisible();
      await page
        .getByLabel('Frame page', { exact: true })
        .fill('750599937895083');
      await page
        .getByRole('button', { name: 'Go to frame page', exact: true })
        .click();
      await expect(inspectedFrames.getByRole('listitem')).toHaveCount(7);
      await expect(
        page.getByRole('button', { name: 'Next frame page', exact: true }),
      ).toBeDisabled();
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);
      expect(workers).toHaveLength(1);
      expect(wasm).toEqual([200]);
      expect(errors).toEqual([]);
    });
  }
}

test('memory and CPU drafts are independent and are not persisted across page visits', async ({
  page,
}) => {
  await page.goto('./#/memory');
  await page.getByLabel('Number of page frames').fill('5');
  await page.getByLabel('Reference string').fill('0 1');
  await page.getByRole('link', { name: 'CPU Scheduling', exact: true }).click();
  await expect(page.getByLabel('Context-switch overhead')).toHaveValue('0');
  await page
    .getByRole('link', { name: 'Page Replacement', exact: true })
    .click();
  await expect(page.getByLabel('Number of page frames')).toHaveValue('3');
  await expect(page.getByLabel('Reference string')).toHaveValue(
    '1, 2, 3, 1, 4, 2, 5',
  );
  await expect(page.getByRole('table')).toHaveCount(0);
});

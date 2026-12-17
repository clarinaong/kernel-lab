import { revealLabDetails } from './disclosures';
import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
function clientEntry(baseURL: string) {
  const manifest = JSON.parse(
    readFileSync(
      new URL('../../dist/.vite/manifest.json', import.meta.url),
      'utf8',
    ),
  ) as Record<string, { file: string }>;
  return new URL(manifest['src/validation/client.ts'].file, baseURL).href;
}
for (const theme of ['light', 'dark']) {
  test(`real progress, responsive controls, cancellation and restart: ${theme}`, async ({
    page,
  }, testInfo) => {
    const workers: string[] = [];
    page.on('worker', (worker) => workers.push(worker.url()));
    await page.setViewportSize({
      width: theme === 'light' ? 375 : 1280,
      height: 1000,
    });
    await page.goto('./#/experiments');
    await page.getByLabel('Theme', { exact: true }).selectOption(theme);
    await page.getByLabel('Experiment module').selectOption('memory');
    await page.getByLabel('Workload source').selectOption('generated');
    await revealLabDetails(page);
    await page.getByLabel('Reference count').fill('40000');
    await page.getByRole('button', { name: 'Generate workload' }).click();
    const compare = page.getByRole('button', { name: 'Compare algorithms' });
    await expect(compare).toBeEnabled();
    await compare.click();
    await expect(page.getByLabel('Execution progress')).toContainText(
      /references completed/,
    );
    await expect(page.getByRole('status')).toHaveText('Comparison running.');
    const opposite = theme === 'light' ? 'dark' : 'light';
    await page.getByLabel('Theme', { exact: true }).selectOption(opposite);
    await expect(page.locator('html')).toHaveAttribute('data-theme', opposite);
    await expect(compare).toBeDisabled();
    await expect(
      page.getByText('0 of 2 algorithm jobs finished.'),
    ).toBeVisible();
    const cancel = page.getByRole('button', { name: 'Cancel comparison' });
    await cancel.focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('status')).toHaveText(
      'Comparison cancelled. Completed results belong to an incomplete comparison.',
    );
    await expect(
      page.getByRole('button', { name: 'Cancelled', exact: true }),
    ).toBeFocused();
    const table = page.getByRole('table', {
      name: 'Page replacement algorithm comparison',
      exact: true,
    });
    await expect(table.getByRole('row', { name: /^FIFO / })).toContainText(
      'cancelled',
    );
    await expect(table.getByRole('row', { name: /^LRU / })).toContainText(
      'not run',
    );
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    await page.screenshot({
      path: testInfo.outputPath('cancelled-comparison.png'),
      fullPage: true,
    });
    await page.getByLabel('Reference count').fill('20');
    await page.getByRole('button', { name: 'Generate workload' }).click();
    await expect(compare).toBeEnabled();
    await compare.click();
    await expect(page.getByRole('status')).toHaveText(
      'Comparison complete. All algorithms succeeded.',
    );
    await expect(
      page.getByText('2 of 2 algorithm jobs finished.'),
    ).toBeVisible();
    expect(workers).toHaveLength(1);
  });
}

test('Optimal preprocessing can be cancelled; queue limits and fresh requests work in real WASM', async ({
  page,
  baseURL,
}) => {
  await page.goto('./');
  const result = await page.evaluate(async (url) => {
    const {
      ValidationWorkerClient,
    }: typeof import('../../src/validation/client') = await import(url);
    const client = new ValidationWorkerClient();
    let start!: () => void;
    const started = new Promise<void>((resolve) => {
      start = resolve;
    });
    const updates: import('../../src/types/generated/inputs').ExecutionProgress[] =
      [];
    const input = {
      algorithm: { type: 'optimal' as const },
      frameCount: 3,
      references: Array.from({ length: 40000 }, (_, i) => i % 64),
    };
    const context = {
      comparisonId: 'preprocessing',
      jobId: 'optimal',
      onProgress: (
        progress: import('../../src/types/generated/inputs').ExecutionProgress,
      ) => {
        updates.push(progress);
        if (progress.phase === 'preprocessing' && progress.preprocessed > 0)
          start();
      },
    };
    try {
      const active = client
        .executeMemory(input, { outputMode: 'summary' }, context)
        .catch((error) => String(error));
      await started;
      const waiting = Array.from({ length: 3 }, () =>
        client
          .executeMemory(input, { outputMode: 'summary' }, context)
          .catch((error) => String(error)),
      );
      const overflow = await client
        .executeMemory(input, { outputMode: 'summary' }, context)
        .catch((error) => String(error));
      await client.cancelExecutions('preprocessing');
      const cancelled = await Promise.all([active, ...waiting]);
      const fresh = await client.executeMemory(
        {
          algorithm: { type: 'fifo' },
          frameCount: 3,
          references: [1, 2, 3, 1, 4, 2, 5],
        },
        { outputMode: 'summary' },
      );
      return {
        updates,
        cancelled,
        overflow,
        fresh,
        disposed: client.isDisposed(),
      };
    } finally {
      client.dispose();
    }
  }, clientEntry(baseURL!));
  expect(
    result.updates.some(
      (progress) =>
        progress.phase === 'preprocessing' &&
        progress.preprocessed > 0 &&
        progress.completed === 0,
    ),
  ).toBe(true);
  expect(result.overflow).toContain('queue limit');
  expect(result.cancelled).toHaveLength(4);
  for (const value of result.cancelled) expect(value).toContain('cancelled');
  expect(result.disposed).toBe(false);
  expect(result.fresh.status).toBe('completed');
  if (result.fresh.status === 'completed')
    expect(result.fresh.result.metrics.faults).toBe(5);
});

test('CPU reports real completed-process counts and configuration edits stop obsolete work', async ({
  page,
}) => {
  await page.goto('./#/experiments');
  await page.getByLabel('Workload source').selectOption('generated');
  await revealLabDetails(page);
  await page.getByLabel('Process count').fill('10000');
  await page.getByRole('button', { name: 'Generate workload' }).click();
  await expect(
    page.getByRole('button', { name: 'Compare algorithms' }),
  ).toBeEnabled();
  await page.getByRole('button', { name: 'Compare algorithms' }).click();
  await expect(page.getByLabel('Execution progress')).toContainText(
    /processes completed/,
  );
  await revealLabDetails(page);
  await page.getByLabel('Context-switch overhead').fill('1');
  await expect(
    page.getByRole('table', { name: 'CPU algorithm comparison', exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByRole('button', { name: 'Compare algorithms' }),
  ).toBeEnabled();
  await page.getByLabel('Process count').fill('3');
  await page.getByRole('button', { name: 'Generate workload' }).click();
  await expect(
    page.getByRole('button', { name: 'Compare algorithms' }),
  ).toBeEnabled();
  await page.getByRole('button', { name: 'Compare algorithms' }).click();
  await expect(page.getByRole('status')).toHaveText(
    'Comparison complete. All algorithms succeeded.',
  );
});

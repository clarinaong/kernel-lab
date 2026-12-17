import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

for (const width of [375, 1440]) {
  test(`example to first CPU event stays focused at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 1100 });
    await page.goto('./#/cpu');
    await expect(
      page.getByRole('heading', { name: 'Simulation inputs' }),
    ).toBeVisible();
    const overhead = page.getByLabel('Context-switch overhead');
    await expect(overhead).toBeHidden();
    await expect(page.getByLabel('CPU example')).toBeHidden();
    await page.getByText('Examples (optional)', { exact: true }).click();
    await page
      .getByRole('button', { name: 'Apply to inputs', exact: true })
      .click();
    await page
      .getByRole('button', { name: 'Run simulation', exact: true })
      .click();
    await expect(
      page.getByRole('img', { name: 'CPU execution timeline' }),
    ).toBeVisible();
    await expect(page.getByLabel('Inspect trace boundary')).toHaveValue('0');
    await expect(page.getByLabel('Completed run summary')).toContainText(
      '14 simulated ticks',
    );
    await page.getByRole('button', { name: 'Next event', exact: true }).click();
    await expect(page.getByLabel('Inspect trace boundary')).toHaveValue('1');
    await expect(
      page.getByRole('region', { name: 'Scheduling explanations' }),
    ).toContainText('P1 arrives');
    await expect(
      page.getByRole('region', { name: 'Completed-run metrics' }),
    ).toBeHidden();
    await page.getByText('Detailed run metrics', { exact: true }).click();
    await expect(
      page.getByRole('region', { name: 'Completed-run metrics' }),
    ).toBeVisible();
    const advanced = page.locator('details').filter({ has: overhead });
    await advanced.locator(':scope > summary').click();
    await overhead.fill('-1');
    await advanced.locator(':scope > summary').click();
    await page
      .getByRole('button', { name: 'Run simulation', exact: true })
      .click();
    await expect(overhead).toBeVisible();
    await expect(overhead).toHaveAttribute('aria-invalid', 'true');
    await advanced.locator(':scope > summary').click();
    await page
      .getByRole('button', { name: 'Run simulation', exact: true })
      .click();
    await expect(overhead).toBeVisible();
    await expect(page.locator('html')).toHaveJSProperty(
      'scrollWidth',
      await page.evaluate(() => innerWidth),
    );
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  });
}

test('memory examples keep detailed totals optional', async ({ page }) => {
  await page.goto('./#/memory');
  await page.getByText('Examples (optional)', { exact: true }).click();
  await page
    .getByRole('button', { name: 'Apply to inputs', exact: true })
    .click();
  await page
    .getByRole('button', { name: 'Run simulation', exact: true })
    .click();
  await page
    .getByRole('button', { name: 'Next reference', exact: true })
    .click();
  await expect(
    page.getByRole('region', { name: 'Frame inspection', exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole('region', { name: 'Completed-run results' }),
  ).toBeHidden();
  await page.getByText('Detailed run metrics', { exact: true }).click();
  await expect(
    page.getByRole('region', { name: 'Completed-run results' }),
  ).toBeVisible();
});

test('comparison works before opening sweeps or tuning', async ({ page }) => {
  await page.goto('./#/experiments');
  await expect(page.getByLabel('Experiment type')).toBeHidden();
  await expect(page.getByLabel('Context-switch overhead')).toBeHidden();
  await page
    .getByRole('button', { name: 'Compare algorithms', exact: true })
    .click();
  await expect(page.getByRole('status')).toHaveText(
    'Comparison complete. All algorithms succeeded.',
  );
  await page.getByText('Parameter sweeps', { exact: true }).click();
  await page.getByLabel('Experiment type').selectOption('sweep');
  await expect(
    page.getByRole('button', { name: 'Run sweep', exact: true }),
  ).toBeVisible();
  await page.getByLabel('Sweep end').fill('1');
  await page.getByLabel('Sweep end').press('Enter');
  await expect(page.getByRole('status')).toHaveText(
    'Sweep complete. All jobs succeeded.',
  );
  await page.getByLabel('Experiment type').selectOption('single');
  await page.getByLabel('Workload source').selectOption('generated');
  const seed = page.getByLabel('Seed');
  await expect(seed).toBeHidden();
  const advanced = page.getByText('Advanced generator settings', {
    exact: true,
  });
  await advanced.click();
  await seed.fill('73');
  await advanced.click();
  await advanced.click();
  await expect(seed).toHaveValue('73');
  await page
    .getByRole('button', { name: 'Generate workload', exact: true })
    .click();
  await expect(
    page.getByRole('button', { name: 'Compare algorithms', exact: true }),
  ).toBeEnabled();
});

test('custom inputs are primary and previewing an example never replaces them', async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 1100 });
  await page.goto('./#/cpu');
  const first = page.getByRole('group', { name: 'Process 1', exact: true });
  await first.getByLabel('CPU burst').fill('9');
  await expect(page.getByLabel('CPU example')).toBeHidden();
  await expect(
    page.getByRole('status', { name: 'Example configuration status' }),
  ).toHaveText('Using the values in Simulation inputs.');
  await page.getByText('Examples (optional)', { exact: true }).click();
  await page.getByLabel('CPU example').selectOption('srtf-preemption');
  await expect(first.getByLabel('CPU burst')).toHaveValue('9');
  await page
    .getByRole('button', { name: 'Apply to inputs', exact: true })
    .click();
  await expect(page.getByLabel('CPU example')).toBeHidden();
  await expect(page.getByLabel('Scheduling algorithm')).toBeFocused();
  await expect(first.getByLabel('CPU burst')).toHaveValue('8');
  await expect(
    page.getByRole('status', { name: 'Example configuration status' }),
  ).toHaveText('Loaded example: SRTF preemption.');
  await first.getByLabel('CPU burst').fill('9');
  await expect(
    page.getByRole('status', { name: 'Example configuration status' }),
  ).toHaveText('Modified from example: SRTF preemption.');
  await page
    .getByRole('button', { name: 'Run simulation', exact: true })
    .click();
  await expect(page.getByLabel('Completed run summary')).toContainText(
    '15 simulated ticks',
  );
});

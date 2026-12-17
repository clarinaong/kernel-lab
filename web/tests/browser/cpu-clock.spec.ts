import { expect, test } from '@playwright/test';

for (const theme of ['light', 'dark']) {
  for (const width of [375, 1280]) {
    test(`CPU clock advances between switches and labels short processes: ${theme}, ${width}px`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 1000 });
      await page.clock.install();
      await page.goto('./#/cpu');
      await page.getByLabel('Theme', { exact: true }).selectOption(theme);
      await page.getByText('Examples (optional)', { exact: true }).click();
      await page
        .getByRole('button', { name: 'Apply to inputs', exact: true })
        .click();
      await page
        .getByRole('button', { name: 'Run simulation', exact: true })
        .click();
      const chart = page.getByRole('img', { name: 'CPU execution timeline' });
      await expect(chart).toBeVisible();
      await expect(chart.getByText('P2', { exact: true })).toBeVisible();
      await expect(chart.getByText('P3', { exact: true })).toBeVisible();
      await page.clock.pauseAt(new Date(Date.now() + 1000));
      await page.getByRole('button', { name: 'Play', exact: true }).click();
      const cursor = page.getByLabel('Inspect trace boundary');
      await expect(cursor).toHaveValue('4');
      const marker = chart
        .locator('[aria-label="Inspected time marker"] line')
        .first();
      const initial = Number(await marker.getAttribute('x1'));
      await page.clock.runFor(999);
      await expect(
        page.getByText('Inspected time: 0 simulated ticks', { exact: true }),
      ).toBeVisible();
      await page.clock.runFor(1);
      await expect(
        page.getByText('Inspected time: 1 simulated ticks', { exact: true }),
      ).toBeVisible();
      expect(Number(await marker.getAttribute('x1'))).toBeGreaterThan(initial);
      await expect(cursor).toHaveValue('4');
      await page.clock.runFor(1000);
      await expect(
        page.getByText('Inspected time: 2 simulated ticks', { exact: true }),
      ).toBeVisible();
      await expect(cursor).toHaveValue('4');
      await page.getByRole('button', { name: 'Pause', exact: true }).click();
      await page.clock.runFor(5000);
      await expect(
        page.getByText('Inspected time: 2 simulated ticks', { exact: true }),
      ).toBeVisible();
      await page.getByRole('button', { name: 'Play', exact: true }).click();
      await page.clock.runFor(10000);
      await expect(
        page.getByText('Inspected time: 12 simulated ticks', { exact: true }),
      ).toBeVisible();
      await expect(cursor).toHaveValue('6');
      await page.clock.runFor(1000);
      await expect(
        page.getByText('Inspected time: 13 simulated ticks', { exact: true }),
      ).toBeVisible();
      await page.clock.runFor(1000);
      await expect(
        page.getByText('Inspected time: 14 simulated ticks', { exact: true }),
      ).toBeVisible();
      await expect(
        page.getByRole('button', { name: 'Play', exact: true }),
      ).toBeDisabled();
      // Individual same-time arrivals remain inspectable with manual stepping.
      await page.getByRole('button', { name: 'Reset', exact: true }).click();
      await page
        .getByRole('button', { name: 'Next event', exact: true })
        .click();
      await expect(cursor).toHaveValue('1');
      await page
        .getByRole('button', { name: 'Next event', exact: true })
        .click();
      await expect(cursor).toHaveValue('2');
      await expect(
        page.getByText('Inspected time: 0 simulated ticks', { exact: true }),
      ).toBeVisible();
      await chart.screenshot({
        path: test.info().outputPath(`kernellab-clock-${theme}-${width}.png`),
      });
    });
  }
}

test('the CPU clock also advances through initial idle time without inventing events', async ({
  page,
}) => {
  await page.clock.install();
  await page.goto('./#/cpu');
  for (let index = 1; index <= 3; index++)
    await page
      .getByRole('group', { name: `Process ${index}`, exact: true })
      .getByLabel('Arrival time')
      .fill('3');
  await page
    .getByRole('button', { name: 'Run simulation', exact: true })
    .click();
  await expect(page.getByLabel('Inspect trace boundary')).toBeVisible();
  await page.clock.pauseAt(new Date(Date.now() + 1000));
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await page.clock.runFor(1000);
  await expect(
    page.getByText('Inspected time: 1 simulated ticks', { exact: true }),
  ).toBeVisible();
  await expect(page.getByLabel('Inspect trace boundary')).toHaveValue('0');
  await expect(
    page.getByText('CPU idle · no running process', { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText(
      'The timeline is at tick 1. Details below show the initial state.',
      { exact: true },
    ),
  ).toBeVisible();
  await page.clock.runFor(2000);
  await expect(
    page.getByText('Inspected time: 3 simulated ticks', { exact: true }),
  ).toBeVisible();
  await expect(page.getByLabel('Inspect trace boundary')).toHaveValue('4');
});

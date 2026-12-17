import { expect, test } from '@playwright/test';

test('overview offers a real scheduler walkthrough and direct lab entry points', async ({
  page,
}) => {
  const workers: string[] = [];
  page.on('worker', (worker) => workers.push(worker.url()));
  await page.goto('./#/');
  await expect(
    page.getByRole('heading', { level: 1, name: 'Operating systems lab' }),
  ).toBeVisible();
  await expect(
    page.getByRole('link', { name: 'kernellab::', exact: true }),
  ).toBeVisible();
  expect(workers).toHaveLength(0);
  await page
    .getByRole('button', { name: 'Start walkthrough', exact: true })
    .click();
  const next = page.getByRole('button', { name: 'Next event', exact: true });
  await expect(next).toBeVisible();
  await expect(page.getByRole('status')).toContainText('Arrival');
  await next.click();
  const monitor = page.getByRole('region', {
    name: 'Walkthrough CPU monitor',
    exact: true,
  });
  await expect(monitor.locator('dd').first()).toHaveText('P1');
  await next.click();
  await expect(monitor.getByRole('list')).toContainText('P2');
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(monitor.getByRole('list')).toHaveCount(0);
  expect(workers).toHaveLength(1);
  await page.getByRole('link', { name: 'Open CPU lab', exact: true }).click();
  await expect(
    page.getByRole('heading', { level: 1, name: 'CPU Scheduling' }),
  ).toBeFocused();
  await expect(
    page.getByRole('button', { name: 'Run simulation', exact: true }),
  ).toBeEnabled();
  await expect(
    page.getByRole('button', { name: 'Play', exact: true }),
  ).toBeDisabled();
});

test('mobile navigation opens by keyboard, closes with Escape and focuses the selected destination', async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto('./#/');
  const open = page.getByRole('button', {
    name: 'Open navigation',
    exact: true,
  });
  await open.focus();
  await page.keyboard.press('Enter');
  const nav = page.getByRole('navigation', { name: 'Primary' });
  await expect(
    nav.getByRole('link', { name: 'Overview', exact: true }),
  ).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(open).toBeFocused();
  await expect(open).toHaveAttribute('aria-expanded', 'false');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');
  await expect(
    page.getByRole('heading', { level: 1, name: 'CPU Scheduling' }),
  ).toBeFocused();
  await expect(open).toHaveAttribute('aria-expanded', 'false');
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
});

test('the reference section explains the implemented lab and preserves the old about link', async ({
  page,
}) => {
  await page.goto('./#/about');
  await expect(
    page.getByRole('heading', { level: 1, name: 'Documentation' }),
  ).toBeVisible();
  await expect(
    page.getByRole('link', { name: 'Documentation', exact: true }),
  ).toHaveAttribute('aria-current', 'page');
  await expect(
    page.getByRole('heading', { name: 'CPU policies', exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText(/Clearing browser data or changing origin/),
  ).toBeVisible();
});

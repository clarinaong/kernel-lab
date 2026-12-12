import { expect, test } from '@playwright/test';

test('direct routes, refresh, history, keyboard and responsive navigation', async ({
  page,
}) => {
  const workers: string[] = [];
  page.on('worker', (worker) => workers.push(worker.url()));
  await page.goto('./#/memory');
  await expect(
    page.getByRole('heading', { name: 'Page Replacement' }),
  ).toBeVisible();
  await page.reload();
  await expect(
    page.getByRole('heading', { name: 'Page Replacement' }),
  ).toBeVisible();
  await page.getByRole('link', { name: 'CPU Scheduling', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: 'CPU Scheduling' }),
  ).toBeFocused();
  await page.goBack();
  await expect(
    page.getByRole('heading', { name: 'Page Replacement' }),
  ).toBeFocused();
  await page.goForward();
  await expect(
    page.getByRole('heading', { name: 'CPU Scheduling' }),
  ).toBeFocused();
  await page.goto('./#/');
  await page.reload();
  await page.keyboard.press('Tab');
  await expect(
    page.getByRole('link', { name: 'Skip to content' }),
  ).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('main')).toBeFocused();
  await page.goto('./#/');
  await page.reload();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await expect(
    page
      .getByRole('banner')
      .getByRole('link', { name: 'KernelLab', exact: true }),
  ).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('combobox', { name: 'Theme' })).toBeFocused();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');
  await expect(
    page.getByRole('heading', { name: 'CPU Scheduling' }),
  ).toBeFocused();
  await page.setViewportSize({ width: 375, height: 812 });
  await expect(page.getByRole('navigation')).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  await page.screenshot({
    path: '/private/tmp/kernellab-navigation-narrow.png',
  });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.screenshot({
    path: '/private/tmp/kernellab-navigation-desktop.png',
  });
  await page.goto('./#/missing');
  await expect(
    page.getByRole('heading', { name: 'Page not found' }),
  ).toBeVisible();
  await page.getByRole('link', { name: 'Return home' }).click();
  await expect(page.getByRole('heading', { name: 'KernelLab' })).toBeFocused();
  expect(workers).toEqual([]);
});

import { Buffer } from 'node:buffer';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import { build } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

// Serve this fixture only through intercepted test requests, without writing a public page.
const assets = new Map<string, string | Buffer>();
let html: string;
test.beforeAll(async () => {
  const result = await build({
    configFile: false,
    root: fileURLToPath(new URL('../../', import.meta.url)),
    plugins: [react(), tailwindcss()],
    publicDir: false,
    logLevel: 'error',
    build: {
      write: false,
      rolldownOptions: {
        input: fileURLToPath(new URL('./fixtures/states.tsx', import.meta.url)),
        output: { entryFileNames: 'states.js' },
      },
    },
  });
  if (Array.isArray(result) || !('output' in result))
    throw new Error('Expected one fixture bundle');
  const styles: string[] = [];
  for (const output of result.output) {
    assets.set(
      output.fileName,
      output.type === 'chunk' ? output.code : Buffer.from(output.source),
    );
    if (output.fileName.endsWith('.css'))
      styles.push(
        `<link rel="stylesheet" href="/__states/${output.fileName}">`,
      );
  }
  html = `<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width, initial-scale=1">${styles.join('')}</head><body><div id="root"></div><script type="module" src="/__states/states.js"></script></body></html>`;
});

for (const theme of ['light', 'dark']) {
  for (const width of [375, 1280]) {
    test(`state rendering and keyboard actions: ${theme}, ${width}px`, async ({
      page,
    }) => {
      await page.route('**/__states/**', async (route) => {
        const path = new URL(route.request().url()).pathname.replace(
          '/__states/',
          '',
        );
        const body = path === 'index.html' ? html : assets.get(path);
        if (body === undefined)
          throw new Error(`Missing fixture asset: ${path}`);
        await route.fulfill({
          body,
          contentType: path.endsWith('.js')
            ? 'application/javascript'
            : path.endsWith('.css')
              ? 'text/css'
              : 'text/html',
        });
      });
      await page.setViewportSize({ width, height: 812 });
      await page.goto(`/__states/index.html?theme=${theme}`);
      const loading = page.getByRole('status');
      await expect(loading).toHaveText('Loading results…');
      await expect(loading).toHaveAttribute('aria-live', 'polite');
      await expect(loading).toHaveCSS(
        'color',
        theme === 'dark' ? 'rgb(203, 213, 225)' : 'rgb(71, 85, 105)',
      );
      await expect(
        page.getByRole('heading', { level: 2, name: 'No matching results' }),
      ).toBeVisible();
      await expect(
        page.getByRole('heading', { level: 2, name: 'Results unavailable' }),
      ).toHaveCSS(
        'color',
        theme === 'dark' ? 'rgb(252, 165, 165)' : 'rgb(185, 28, 28)',
      );
      await expect(page.getByRole('alert')).toHaveCount(0);
      await expect(
        page.getByText('Retry requested', { exact: true }),
      ).toHaveCount(0);
      await page.keyboard.press('Tab');
      await expect(
        page.getByRole('link', { name: 'Change search' }),
      ).toBeFocused();
      await page.keyboard.press('Tab');
      const retry = page.getByRole('button', { name: 'Try again' });
      await expect(retry).toBeFocused();
      await expect(retry).toHaveCSS('outline-style', 'solid');
      await expect(retry).toHaveCSS('outline-width', '2px');
      await page.keyboard.press('Enter');
      await expect(
        page.getByText('Retry requested', { exact: true }),
      ).toBeVisible();
      await expect(retry).toBeFocused();
      await page.keyboard.press('Tab');
      const showError = page.getByRole('button', { name: 'Show new error' });
      await expect(showError).toBeFocused();
      await page.keyboard.press('Space');
      await expect(
        page
          .getByRole('alert')
          .getByRole('heading', { name: 'Search unavailable', level: 2 }),
      ).toBeVisible();
      await expect(page.getByRole('alert')).toContainText(
        'Try searching again later.',
      );
      await expect(showError).toBeFocused();
      await expect(page.getByRole('alert').getByRole('button')).toHaveCount(0);
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);
      await page.screenshot({
        path: `/private/tmp/kernellab-states-${theme}-${width}.png`,
        fullPage: true,
      });
    });
  }
  test(`unfinished module headings and theme remain functional: ${theme}`, async ({
    page,
  }) => {
    await page.goto('./#/');
    const select = page.getByRole('combobox', { name: 'Theme' });
    await select.selectOption(theme);
    for (const [label, description] of [
      ['CPU Scheduling', 'CPU scheduling simulations are not yet available.'],
      [
        'Page Replacement',
        'Page replacement simulations are not yet available.',
      ],
      ['Experiments', 'Experiments are not yet available.'],
      ['Saved Experiments', 'Saved experiments are not yet available.'],
    ]) {
      await page
        .getByRole('navigation')
        .getByRole('link', { name: label, exact: true })
        .click();
      await expect(
        page.getByRole('heading', { level: 1, name: label }),
      ).toBeFocused();
      await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
      await expect(
        page.getByRole('heading', { level: 2, name: 'Not yet available' }),
      ).toBeVisible();
      await expect(page.getByText(description, { exact: true })).toBeVisible();
      await expect(page.getByRole('status')).toHaveCount(0);
      await expect(page.getByRole('alert')).toHaveCount(0);
      await expect(select).toHaveValue(theme);
      await expect(page.locator('html')).toHaveCSS('color-scheme', theme);
    }
  });
}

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
        input: fileURLToPath(
          new URL('./fixtures/metrics.tsx', import.meta.url),
        ),
        output: { entryFileNames: 'metrics.js' },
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
        `<link rel="stylesheet" href="/__metrics/${output.fileName}">`,
      );
  }
  html = `<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width, initial-scale=1">${styles.join('')}</head><body><div id="root"></div><script type="module" src="/__metrics/metrics.js"></script></body></html>`;
});

for (const theme of ['light', 'dark']) {
  for (const width of [320, 1280]) {
    test(`metric fixtures: ${theme}, ${width}px`, async ({ page }) => {
      await page.route('**/__metrics/**', async (route) => {
        const path = new URL(route.request().url()).pathname.replace(
          '/__metrics/',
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
      await page.setViewportSize({ width, height: 900 });
      await page.goto(`/__metrics/index.html?theme=${theme}`);
      const metric = (label: string) =>
        page
          .getByText(label, { exact: true })
          .locator('..')
          .getByRole('definition');
      const count = metric('Page faults');
      const waiting = metric('Mean waiting time');
      await expect(count).toHaveText('25 page faults');
      await expect(waiting.getByText('8.33', { exact: true })).toBeVisible();
      await expect(
        waiting.getByText('simulated ticks', { exact: true }),
      ).toBeVisible();
      await expect(
        waiting.getByText('Mean time spent in the ready queue.'),
      ).toBeVisible();
      await expect(metric('Hit rate')).toHaveText('75%');
      await expect(
        metric('Throughput').getByText('1.23E-7', { exact: true }),
      ).toBeVisible();
      await expect(
        metric('Throughput').getByText('processes per tick', { exact: true }),
      ).toBeVisible();
      await expect(metric('Zero count')).toHaveText('0');
      await expect(
        metric('Missing measurement').getByText('Not available', {
          exact: true,
        }),
      ).toBeVisible();
      await expect(
        metric('Explicit locale').getByText('1.234,57', { exact: true }),
      ).toBeVisible();
      await expect(page.getByRole('definition')).toHaveCount(8);
      await expect(page.getByRole('status')).toHaveCount(0);
      await expect(page.getByRole('alert')).toHaveCount(0);
      await expect(page.locator('[aria-live]')).toHaveCount(0);
      const value = waiting.getByText('8.33', { exact: true });
      await expect(value).toHaveCSS('font-variant-numeric', 'tabular-nums');
      await expect(value).toHaveCSS(
        'color',
        theme === 'dark' ? 'rgb(240, 239, 245)' : 'rgb(34, 34, 37)',
      );
      const first = (await count.locator('..').boundingBox())!;
      const second = (await waiting.locator('..').boundingBox())!;
      if (width === 320) {
        expect(second.y).toBeGreaterThanOrEqual(first.y + first.height);
        expect(second.x).toBe(first.x);
        const longLabel = (await page
          .getByText(/^Long label /, { exact: false })
          .boundingBox())!;
        expect(longLabel.height).toBeGreaterThan(21);
      } else {
        expect(second.x).toBeGreaterThan(first.x + first.width);
        expect(second.y).toBe(first.y);
      }
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);
      await page.screenshot({
        path: test.info().outputPath(`kernellab-metrics-${theme}-${width}.png`),
        fullPage: true,
      });
    });
  }
}

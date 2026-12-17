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
        input: fileURLToPath(new URL('./fixtures/charts.tsx', import.meta.url)),
        output: { entryFileNames: 'charts.js' },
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
        `<link rel="stylesheet" href="/__charts/${output.fileName}">`,
      );
  }
  html = `<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width, initial-scale=1">${styles.join('')}</head><body><div id="root"></div><script type="module" src="/__charts/charts.js"></script></body></html>`;
});

for (const theme of ['light', 'dark']) {
  for (const width of [320, 1280]) {
    test(`statistical charts: ${theme}, ${width}px`, async ({ page }) => {
      const errors: string[] = [];
      page.on('pageerror', (error) => errors.push(error.message));
      await page.route('**/__charts/**', async (route) => {
        const path = new URL(route.request().url()).pathname.replace(
          '/__charts/',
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
      await page.setViewportSize({ width, height: 1000 });
      await page.goto(`/__charts/index.html?theme=${theme}`);
      const cpu = page.getByRole('application', {
        name: 'CPU comparison fixture chart',
        exact: true,
      });
      const memory = page.getByRole('application', {
        name: 'Memory sweep fixture chart',
        exact: true,
      });
      await expect(cpu).toBeVisible();
      await expect(memory).toBeVisible();
      await expect(page.getByRole('application')).toHaveCount(3);
      await expect(
        page.getByRole('heading', {
          name: 'No chart data available',
          level: 3,
        }),
      ).toBeVisible();
      await expect(
        page.getByText('Vertical axis: Waiting time (simulated ticks)').first(),
      ).toBeVisible();
      await expect(
        page.getByText('Vertical axis: Reference rate (%)'),
      ).toBeVisible();
      await expect(
        page.getByText('Horizontal axis: Frame count (frames)'),
      ).toBeVisible();
      await expect(
        page.getByRole('list', { name: 'Series' }).nth(1),
      ).toContainText('Fault rate with a long readable legend name');
      // Recharts' public accessibility behavior exposes point values through arrow-key navigation.
      await cpu.focus();
      await expect(cpu).toHaveCSS('outline-style', 'solid');
      await page.keyboard.press('ArrowRight');
      await expect(page.getByRole('status')).toContainText('Mean waiting:');
      const status = page.getByRole('status');
      await expect(status).toHaveAttribute('aria-live', 'polite');
      await page.keyboard.press('Tab');
      const cpuDisclosure = page
        .getByText('View data', { exact: false })
        .first();
      await expect(cpuDisclosure).toBeFocused();
      await expect(cpuDisclosure).toHaveCSS('outline-style', 'solid');
      await expect(cpuDisclosure).toHaveCSS('outline-width', '2px');
      await page.keyboard.press('Enter');
      const cpuTable = page.getByRole('table', {
        name: 'CPU comparison fixture — data',
      });
      await expect(cpuTable).toBeVisible();
      await expect(cpuTable.getByRole('rowheader')).toHaveText([
        'CPU fixture B',
        'CPU fixture A',
        'CPU fixture C',
      ]);
      await expect(
        cpuTable.getByRole('cell', { name: '8.33', exact: true }),
      ).toBeVisible();
      await expect(
        cpuTable.getByRole('cell', { name: '0', exact: true }),
      ).toHaveCount(2);
      await expect(
        cpuTable.getByRole('cell', { name: 'Not available', exact: true }),
      ).toHaveCount(2);
      const memoryDisclosure = page
        .getByText('View data', { exact: false })
        .nth(1);
      await memoryDisclosure.focus();
      await page.keyboard.press('Space');
      const memoryTable = page.getByRole('table', {
        name: 'Memory sweep fixture — data',
      });
      await expect(memoryTable).toBeVisible();
      await expect(memoryTable.getByRole('rowheader')).toHaveText([
        '2',
        '4',
        '6',
        '8',
      ]);
      await expect(
        memoryTable
          .getByRole('row', { name: /^4 / })
          .getByRole('cell', { name: 'Not available', exact: true }),
      ).toHaveCount(2);
      await expect(
        memoryTable.getByRole('cell', { name: '90%', exact: true }),
      ).toBeVisible();
      // Valid points beyond a requested domain stay represented on numeric axes.
      await expect(memory.getByText('2', { exact: true })).toBeVisible();
      await expect(memory.getByText('8', { exact: true })).toBeVisible();
      const unavailableDisclosure = page
        .getByText('View data', { exact: false })
        .nth(3);
      await unavailableDisclosure.focus();
      await page.keyboard.press('Enter');
      await expect(
        page.getByRole('table', { name: 'Unavailable fixture — data' }),
      ).toBeVisible();
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);
      const before = (await cpu.boundingBox())!.width;
      await page.setViewportSize({
        width: width === 320 ? 960 : 375,
        height: 1000,
      });
      await expect
        .poll(async () => (await cpu.boundingBox())!.width)
        .not.toBe(before);
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);
      await page.setViewportSize({ width, height: 1000 });
      // Confirm theme-token palette strokes contrast with the actual page background.
      const contrast = await page.evaluate(() => {
        const style = getComputedStyle(document.documentElement);
        const luminance = (color: string) => {
          const hex = color.trim().slice(1);
          const full =
            hex.length === 3 ? [...hex].map((c) => c + c).join('') : hex;
          const rgb = full
            .match(/../g)!
            .map((value) => parseInt(value, 16) / 255)
            .map((c) =>
              c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4,
            );
          return rgb[0] * 0.2126 + rgb[1] * 0.7152 + rgb[2] * 0.0722;
        };
        const background = luminance(style.getPropertyValue('--page'));
        return [
          '--accent',
          '--chart-series-2',
          '--chart-series-3',
          '--chart-series-4',
        ].map((token) => {
          const foreground = luminance(style.getPropertyValue(token));
          return (
            (Math.max(background, foreground) + 0.05) /
            (Math.min(background, foreground) + 0.05)
          );
        });
      });
      for (const ratio of contrast) expect(ratio).toBeGreaterThanOrEqual(3);
      await page.screenshot({
        path: test.info().outputPath(`kernellab-charts-${theme}-${width}.png`),
        fullPage: true,
      });
      expect(errors).toEqual([]);
    });
  }
}

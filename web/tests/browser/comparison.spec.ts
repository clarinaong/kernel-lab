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
          new URL('./fixtures/comparison.tsx', import.meta.url),
        ),
        output: { entryFileNames: 'comparison.js' },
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
        `<link rel="stylesheet" href="/__comparison/${output.fileName}">`,
      );
  }
  html = `<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width, initial-scale=1">${styles.join('')}</head><body><div id="root"></div><script type="module" src="/__comparison/comparison.js"></script></body></html>`;
});

for (const theme of ['light', 'dark']) {
  for (const width of [320, 1280]) {
    test(`comparison tables: ${theme}, ${width}px`, async ({ page }) => {
      await page.route('**/__comparison/**', async (route) => {
        const path = new URL(route.request().url()).pathname.replace(
          '/__comparison/',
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
      await page.goto(`/__comparison/index.html?theme=${theme}`);
      const cpu = page.getByRole('table', { name: 'CPU comparison fixtures' });
      const memory = page.getByRole('table', {
        name: 'Memory comparison fixtures',
      });
      await expect(cpu.getByRole('columnheader')).toHaveCount(5);
      await expect(memory.getByRole('columnheader')).toHaveCount(5);
      await expect(cpu.getByRole('rowheader').nth(0)).toHaveText(
        /^CPU fixture B /,
      );
      await expect(cpu.getByRole('rowheader').nth(1)).toHaveText(
        'CPU fixture A',
      );
      await expect(
        cpu.getByRole('cell', { name: '8.33', exact: true }),
      ).toBeVisible();
      await expect(
        cpu.getByRole('cell', { name: '1.23E-7', exact: true }),
      ).toBeVisible();
      await expect(
        cpu.getByRole('cell', { name: '0', exact: true }),
      ).toBeVisible();
      await expect(
        cpu.getByRole('cell', { name: 'Not available', exact: true }),
      ).toHaveCount(2);
      await expect(
        memory.getByRole('cell', { name: '75%', exact: true }),
      ).toBeVisible();
      const number = memory.getByRole('cell', { name: '25', exact: true });
      await expect(number).toHaveCSS('font-variant-numeric', 'tabular-nums');
      await expect(number).toHaveCSS('text-align', 'end');
      await expect(number).toHaveCSS(
        'color',
        theme === 'dark' ? 'rgb(240, 239, 245)' : 'rgb(34, 34, 37)',
      );
      const empty = page.getByRole('table', {
        name: 'Empty comparison fixture',
      });
      await expect(empty).toHaveAccessibleDescription(
        'No comparison results are available yet.',
      );
      await expect(empty.getByRole('cell')).toHaveCount(0);
      await expect(empty.getByRole('row')).toHaveCount(1);
      const compact = page.getByRole('table', {
        name: 'Compact comparison fixture',
      });
      expect(await compact.locator('..').getAttribute('tabindex')).toBeNull();
      for (const caption of [
        'CPU comparison fixtures',
        'Memory comparison fixtures',
        'Empty comparison fixture',
      ]) {
        const table = page.getByRole('table', { name: caption });
        if (width === 320) {
          const scroll = page.getByRole('region', {
            name: caption,
            exact: true,
          });
          await page.keyboard.press('Tab');
          await expect(scroll).toBeFocused();
          await expect(scroll).toHaveCSS('outline-style', 'solid');
          await expect(scroll).toHaveCSS('outline-width', '2px');
          const before = await scroll.evaluate((element) => element.scrollLeft);
          await page.keyboard.press('ArrowRight');
          await expect
            .poll(() => scroll.evaluate((element) => element.scrollLeft))
            .toBeGreaterThan(before);
          expect(
            await scroll.evaluate(
              (element) => element.scrollWidth > element.clientWidth,
            ),
          ).toBe(true);
        } else {
          expect(await table.locator('..').getAttribute('tabindex')).toBeNull();
        }
      }
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);
      const longHeader = (await cpu
        .getByRole('rowheader')
        .first()
        .boundingBox())!;
      expect(longHeader.height).toBeGreaterThan(50);
      await page.screenshot({
        path: test
          .info()
          .outputPath(`kernellab-comparison-${theme}-${width}.png`),
        fullPage: true,
      });
      // Re-measure on viewport changes and remove the keyboard region when it no longer scrolls.
      if (width === 320) {
        await page.setViewportSize({ width: 1280, height: 900 });
        await expect(
          page.getByRole('region', {
            name: 'CPU comparison fixtures',
            exact: true,
          }),
        ).toHaveCount(0);
      }
    });
  }
}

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
          new URL('./fixtures/layouts.tsx', import.meta.url),
        ),
        output: { entryFileNames: 'layouts.js' },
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
        `<link rel="stylesheet" href="/__layouts/${output.fileName}">`,
      );
  }
  html = `<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width, initial-scale=1">${styles.join('')}</head><body><div id="root"></div><script type="module" src="/__layouts/layouts.js"></script></body></html>`;
});

for (const layout of ['learn', 'experiment']) {
  for (const theme of ['light', 'dark']) {
    for (const viewport of [
      { name: 'desktop', width: 1280, zoom: 1, stacked: false },
      { name: '320px', width: 320, zoom: 1, stacked: true },
      {
        name: '640 CSS px (200% zoom equivalent)',
        width: 640,
        zoom: 1,
        stacked: true,
      },
      { name: '200% CSS zoom', width: 1280, zoom: 2, stacked: true },
    ]) {
      test(`${layout}, ${theme}, ${viewport.name}: reflow, order and contained scrolling`, async ({
        page,
      }) => {
        await page.route('**/__layouts/**', async (route) => {
          const path = new URL(route.request().url()).pathname.replace(
            '/__layouts/',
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
        await page.setViewportSize({ width: viewport.width, height: 900 });
        await page.goto(
          `/__layouts/index.html?layout=${layout}&theme=${theme}`,
        );
        await page
          .getByRole('heading', { name: 'Configuration', level: 2 })
          .waitFor();
        if (viewport.zoom !== 1)
          await page.evaluate((zoom) => {
            document.documentElement.style.zoom = String(zoom);
          }, viewport.zoom);
        const firstMain =
          layout === 'learn'
            ? page.getByRole('figure', { name: 'Wide visualization' })
            : page.getByRole('heading', { name: 'Summary', level: 2 });
        const configuration = page.getByRole('heading', {
          name: 'Configuration',
          level: 2,
        });
        const configBox = (await configuration.boundingBox())!;
        const mainBox = (await firstMain.boundingBox())!;
        if (viewport.stacked) {
          expect(mainBox.y).toBeGreaterThan(configBox.y + configBox.height);
          // Visualization has padding inside its scroll container.
          expect(Math.abs(mainBox.x - configBox.x)).toBeLessThanOrEqual(
            8 * viewport.zoom,
          );
        } else {
          expect(mainBox.x).toBeGreaterThan(configBox.x + configBox.width);
          expect(Math.abs(mainBox.y - configBox.y)).toBeLessThanOrEqual(8);
        }
        const names =
          layout === 'learn'
            ? [
                'Configuration',
                'Visualization',
                'Playback',
                'Explanation',
                'Metrics',
              ]
            : ['Configuration', 'Execution', 'Summary', 'Comparison'];
        const links = page.getByRole('link');
        expect(await links.allTextContents()).toHaveLength(names.length);
        for (const [index, name] of names.entries()) {
          await expect(links.nth(index)).toHaveAccessibleName(`${name} action`);
          await page.keyboard.press('Tab');
          const link = page.getByRole('link', {
            name: `${name} action`,
            exact: true,
          });
          await expect(link).toBeFocused();
          await expect(link).toHaveCSS('outline-style', 'solid');
          await expect(link).toHaveCSS('outline-width', '2px');
          await expect(link).toHaveCSS(
            'outline-color',
            theme === 'dark' ? 'rgb(96, 165, 250)' : 'rgb(29, 78, 216)',
          );
        }
        const wide =
          layout === 'learn'
            ? page.getByRole('figure', { name: 'Wide visualization' })
            : page.getByRole('table', { name: 'Comparison results' });
        const scroll = wide.locator('..');
        const dimensions = await scroll.evaluate((element) => ({
          width: element.clientWidth,
          content: element.scrollWidth,
          left: element.scrollLeft,
          overflow: getComputedStyle(element).overflowX,
        }));
        expect(dimensions.content).toBeGreaterThan(dimensions.width);
        expect(dimensions.overflow).toBe('auto');
        // Tabbing to the far edge of the caller's content scrolls its own container.
        expect(dimensions.left).toBeGreaterThan(0);
        expect(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth,
          ),
        ).toBe(true);
        const laterNames =
          layout === 'learn'
            ? ['Playback', 'Explanation', 'Metrics']
            : viewport.stacked
              ? ['Execution', 'Summary']
              : [];
        let previousY = -1;
        for (const name of laterNames) {
          const box = (await page
            .getByRole('heading', { name, level: 2 })
            .boundingBox())!;
          expect(box.y).toBeGreaterThan(previousY);
          previousY = box.y;
        }
        await page.screenshot({
          path: `/private/tmp/kernellab-layout-${layout}-${theme}-${viewport.width}-${viewport.zoom}.png`,
          fullPage: true,
        });
      });
    }
  }
}

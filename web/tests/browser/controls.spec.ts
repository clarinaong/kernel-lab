import { Buffer } from 'node:buffer';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import type { Locator } from '@playwright/test';
import { build } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

// Bundle only in memory and serve through intercepted requests, never a public page.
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
          new URL('./fixtures/controls.tsx', import.meta.url),
        ),
        output: { entryFileNames: 'controls.js' },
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
        `<link rel="stylesheet" href="/__controls/${output.fileName}">`,
      );
  }
  html = `<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width, initial-scale=1">${styles.join('')}</head><body><div id="root"></div><script type="module" src="/__controls/controls.js"></script></body></html>`;
});

async function expectTextContrast(control: Locator) {
  const ratio = await control.evaluate((element) => {
    const css = getComputedStyle(element);
    const luminance = (color: string) => {
      const rgb = color
        .match(/[\d.]+/g)!
        .slice(0, 3)
        .map(Number)
        .map((c) => c / 255)
        .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
      return rgb[0] * 0.2126 + rgb[1] * 0.7152 + rgb[2] * 0.0722;
    };
    const foreground = luminance(css.color);
    const background = luminance(css.backgroundColor);
    return (
      (Math.max(foreground, background) + 0.05) /
      (Math.min(foreground, background) + 0.05)
    );
  });
  expect(ratio).toBeGreaterThanOrEqual(4.5);
}

for (const theme of ['light', 'dark']) {
  for (const width of [375, 1280]) {
    test(`native controls, keyboard, focus and states: ${theme}, ${width}px`, async ({
      page,
    }) => {
      await page.route('**/__controls/**', async (route) => {
        const path = new URL(route.request().url()).pathname.replace(
          '/__controls/',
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
      await page.setViewportSize({ width, height: 1100 });
      await page.goto(`/__controls/index.html?theme=${theme}`);
      const name = page.getByRole('textbox', { name: 'Name', exact: true });
      const amount = page.getByRole('spinbutton', { name: 'Amount' });
      const choice = page.getByRole('combobox', {
        name: 'Choice',
        exact: true,
      });
      const notes = page.getByRole('textbox', { name: 'Notes' });
      const submit = page.getByRole('button', { name: 'Submit', exact: true });
      const disabled = page.getByRole('button', { name: 'Unavailable button' });
      const secondary = page.getByRole('button', { name: 'Show error' });
      await page.keyboard.press('Tab');
      await expect(name).toBeFocused();
      for (const control of [name, amount, choice, notes, secondary, submit]) {
        await expect(control).toBeFocused();
        await expect(control).toHaveCSS('outline-style', 'solid');
        await expect(control).toHaveCSS('outline-width', '2px');
        await expect(control).toHaveCSS(
          'outline-color',
          theme === 'dark' ? 'rgb(96, 165, 250)' : 'rgb(29, 78, 216)',
        );
        if (control === name) await page.keyboard.type('Test');
        if (control === amount) {
          await expect(control).toHaveValue('');
          await page.keyboard.type('1.5');
          await expect(control).toHaveValue('1.5');
        }
        if (control === choice) {
          await page.keyboard.press('b');
          await expect(control).toHaveValue('b');
        }
        if (control === notes) {
          await page.keyboard.type('First line');
          await page.keyboard.press('Enter');
          await page.keyboard.type('Second line');
          await expect(control).toHaveValue('First line\nSecond line');
        }
        await page.keyboard.press('Tab');
      }
      for (const control of [
        name,
        amount,
        choice,
        notes,
        secondary,
        submit,
        disabled,
      ])
        await expectTextContrast(control);
      await expect(disabled).toBeDisabled();
      await expect(
        page.getByLabel('Unavailable input', { exact: true }),
      ).toBeDisabled();
      await expect(
        page.getByLabel('Unavailable select', { exact: true }),
      ).toBeDisabled();
      await expect(
        page.getByLabel('Unavailable textarea', { exact: true }),
      ).toBeDisabled();
      await name.hover();
      await expect(name).toHaveCSS(
        'border-color',
        theme === 'dark' ? 'rgb(147, 197, 253)' : 'rgb(29, 78, 216)',
      );
      await secondary.hover();
      await expect(secondary).toHaveCSS(
        'background-color',
        theme === 'dark' ? 'rgb(15, 23, 42)' : 'rgb(248, 250, 252)',
      );
      await submit.hover();
      await expect(submit).toHaveCSS(
        'background-color',
        theme === 'dark' ? 'rgb(191, 219, 254)' : 'rgb(30, 64, 175)',
      );
      await expectTextContrast(submit);
      await secondary.click();
      await expect(page.getByText('Submitted', { exact: true })).toHaveCount(0);
      await expect(amount).toHaveAccessibleDescription(
        'Enter an amount. Check this amount.',
      );
      await expect(amount).toHaveCSS(
        'border-color',
        theme === 'dark' ? 'rgb(252, 165, 165)' : 'rgb(185, 28, 28)',
      );
      await page.screenshot({
        path: `/private/tmp/kernellab-controls-${theme}-${width}.png`,
        fullPage: true,
      });
      await page.getByRole('button', { name: 'Clear error' }).click();
      await expect(amount).not.toHaveAttribute('aria-invalid');
      await expect(amount).toHaveAccessibleDescription('Enter an amount.');
      await name.fill('');
      await submit.click();
      await expect(name).toBeFocused();
      await expect(page.getByText('Submitted', { exact: true })).toHaveCount(0);
      await name.fill('Test');
      await submit.focus();
      await page.keyboard.press('Enter');
      await expect(page.getByText('Submitted', { exact: true })).toBeVisible();
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);
    });
  }
}

import { expect, test } from '@playwright/test';

for (const scheme of ['light', 'dark'] as const) {
  for (const saved of [null, 'system', 'light', 'dark', 'invalid']) {
    test(`initial rendering: system ${scheme}, saved ${saved}`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme: scheme });
      await page.addInitScript((value) => {
        if (value !== null) localStorage.setItem('kernellab.theme', value);
      }, saved);
      await page.goto('./');
      const resolved = saved === 'light' || saved === 'dark' ? saved : scheme;
      await expect(page.locator('body')).toHaveCSS(
        'background-color',
        resolved === 'dark' ? 'rgb(22, 23, 27)' : 'rgb(249, 248, 245)',
      );
      await expect(page.locator('html')).toHaveCSS('color-scheme', resolved);
      await expect(page.getByRole('combobox', { name: 'Theme' })).toHaveValue(
        saved === 'light' || saved === 'dark' ? saved : 'system',
      );
    });
  }
}

test('applies the initial theme while application JavaScript is still blocked', async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await page.addInitScript(() =>
    localStorage.setItem('kernellab.theme', 'dark'),
  );
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route('**/assets/*.js', async (route) => {
    await gate;
    await route.continue();
  });
  const navigation = page.goto('./');
  try {
    await expect(page.locator('html')).toHaveCSS('color-scheme', 'dark');
    await expect(page.locator('body')).toHaveCSS(
      'background-color',
      'rgb(22, 23, 27)',
    );
    expect(await page.locator('#root').innerHTML()).toBe('');
  } finally {
    release();
    await navigation;
  }
  await expect(page.getByRole('combobox', { name: 'Theme' })).toHaveValue(
    'dark',
  );
});

test('selection persists through routing and reload; only System follows media changes', async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await page.goto('./#/cpu');
  const select = page.getByRole('combobox', { name: 'Theme' });
  for (const preference of ['dark', 'light', 'system']) {
    await select.selectOption(preference);
    expect(
      await page.evaluate(() => localStorage.getItem('kernellab.theme')),
    ).toBe(preference);
    await page.reload();
    await expect(select).toHaveValue(preference);
    for (const scheme of ['dark', 'light'] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      const resolved = preference === 'system' ? scheme : preference;
      await expect(page.locator('html')).toHaveCSS('color-scheme', resolved);
      await expect(page.locator('body')).toHaveCSS(
        'background-color',
        resolved === 'dark' ? 'rgb(22, 23, 27)' : 'rgb(249, 248, 245)',
      );
    }
    await expect(
      page.getByRole('heading', { name: 'CPU Scheduling' }),
    ).toBeVisible();
    expect(new URL(page.url()).hash).toBe('#/cpu');
  }
});

test('blocked storage still allows startup and session changes', async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.addInitScript(() => {
    Object.defineProperty(window, 'localStorage', {
      get() {
        throw new Error('blocked');
      },
    });
  });
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('./');
  const select = page.getByRole('combobox', { name: 'Theme' });
  await expect(select).toHaveValue('system');
  await expect(page.locator('body')).toHaveCSS(
    'background-color',
    'rgb(22, 23, 27)',
  );
  await select.selectOption('light');
  await expect(select).toHaveValue('light');
  await expect(page.locator('body')).toHaveCSS(
    'background-color',
    'rgb(249, 248, 245)',
  );
  expect(errors).toEqual([]);
});

for (const theme of ['light', 'dark']) {
  for (const width of [375, 1280]) {
    test(`${theme} rendering, focus and contrast at ${width}px`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 812 });
      await page.goto('./#/cpu');
      await page.getByRole('combobox', { name: 'Theme' }).selectOption(theme);
      const select = page.getByRole('combobox', { name: 'Theme' });
      await select.focus();
      await page.keyboard.press('Tab');
      await page.keyboard.press('Shift+Tab');
      await expect(select).toBeFocused();
      await expect(select).toHaveCSS('outline-style', 'solid');
      await expect(select).toHaveCSS('outline-width', '2px');
      await expect(select).toHaveCSS(
        'background-color',
        theme === 'dark' ? 'rgb(30, 32, 37)' : 'rgb(255, 255, 255)',
      );
      await expect(select).toHaveCSS(
        'color',
        theme === 'dark' ? 'rgb(240, 239, 245)' : 'rgb(34, 34, 37)',
      );
      await expect(
        page.getByText(
          'Run a simulation to view execution, idle time, and context switches.',
          { exact: true },
        ),
      ).toHaveCSS(
        'color',
        theme === 'dark' ? 'rgb(185, 186, 199)' : 'rgb(86, 84, 92)',
      );
      const toggle = page.getByRole('button', {
        name: 'Open navigation',
        exact: true,
      });
      if (await toggle.isVisible()) await toggle.click();
      const active = page.getByRole('link', {
        name: 'CPU Scheduling',
        exact: true,
      });
      await expect(active).toHaveAttribute('aria-current', 'page');
      await expect(active).toHaveCSS('font-weight', '700');
      const results = await page.evaluate(() => {
        const css = getComputedStyle(document.documentElement);
        const luminance = (hex: string) => {
          const value = hex.trim().slice(1);
          const full =
            value.length === 3 ? [...value].map((c) => c + c).join('') : value;
          const rgb = full
            .match(/../g)!
            .map((value) => parseInt(value, 16) / 255)
            .map((c) =>
              c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4,
            );
          return rgb[0] * 0.2126 + rgb[1] * 0.7152 + rgb[2] * 0.0722;
        };
        return ['page', 'surface'].flatMap((background) =>
          [
            'primary',
            'secondary',
            'accent',
            'accent-hover',
            'error',
            'warning',
            'success',
            'focus',
            'border',
          ].map((foreground) => {
            const a = luminance(css.getPropertyValue(`--${foreground}`));
            const b = luminance(css.getPropertyValue(`--${background}`));
            return {
              foreground,
              background,
              ratio: (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05),
            };
          }),
        );
      });
      for (const result of results) {
        expect(result.ratio, JSON.stringify(result)).toBeGreaterThanOrEqual(
          ['focus', 'border'].includes(result.foreground) ? 3 : 4.5,
        );
      }
      console.log(
        `${theme} contrast: minimum text ${Math.min(...results.filter((r) => !['focus', 'border'].includes(r.foreground)).map((r) => r.ratio)).toFixed(2)}:1; border/focus ${Math.min(...results.filter((r) => ['focus', 'border'].includes(r.foreground)).map((r) => r.ratio)).toFixed(2)}:1`,
      );
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);
    });
  }
}

test('theme selection has a tight keyboard ring and no persistent pointer halo', async ({
  page,
}) => {
  await page.goto('./#/cpu');
  const select = page.getByLabel('Theme', { exact: true });
  await select.focus();
  await select.dispatchEvent('pointerdown');
  await select.selectOption('dark');
  await expect(select).toHaveCSS('outline-style', 'none');
  await select.focus();
  await page.keyboard.press('ArrowUp');
  await expect(select).toHaveCSS('outline-style', 'solid');
  await expect(select).toHaveCSS('outline-offset', '1px');
});

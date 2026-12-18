import { expect, test } from '@playwright/test';

for (const theme of ['light', 'dark']) {
  test(`reference strip stays bounded with fallback fonts ${theme}`, async ({
    page,
  }) => {
    await page.route('**/*.woff2', (route) => route.abort());
    // Include the space that classic scrollbars take from a 1336px viewport.
    await page.setViewportSize({ width: 1306, height: 768 });
    await page.goto('./#/memory');
    await page.getByLabel('Theme', { exact: true }).selectOption(theme);
    await page.getByLabel('Reference string').fill('1,2,3,1,4,2,5,1,2');
    await page
      .getByRole('button', { name: 'Run simulation', exact: true })
      .click();
    const lastReference = page.getByRole('button', {
      name: 'Reference 8, page 2: Fault',
      exact: true,
    });
    await lastReference.focus();
    await page.keyboard.press('Enter');
    await expect(lastReference).toHaveAttribute('aria-pressed', 'true');
    const strip = page.getByRole('list', {
      name: 'Reference strip',
      exact: true,
    });
    expect(
      await strip.evaluate((element) => {
        const button = element.querySelector('[aria-pressed="true"]')!;
        const bounds = button.getBoundingClientRect();
        const viewport = element.getBoundingClientRect();
        return bounds.left >= viewport.left && bounds.right <= viewport.right;
      }),
    ).toBe(true);
    await page.evaluate(async () => {
      await document.fonts.ready;
      window.scrollTo(0, 0);
    });
    const frames = await page
      .getByRole('list', { name: 'Inspected frames', exact: true })
      .boundingBox();
    expect(frames!.y + frames!.height).toBeLessThan(768);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
  });
}

for (const theme of ['light', 'dark']) {
  for (const [width, height, enlarged] of [
    [1366, 768, false],
    // Reserve 30px for classic scrollbars; macOS overlay scrollbars hide this wrap.
    [1336, 768, false],
    [1306, 768, false],
    [1440, 900, false],
    [375, 812, false],
    [1366, 768, true],
  ] as const) {
    test(`compact learning view ${theme} ${width} enlarged=${enlarged}`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height });
      await page.goto('./#/memory');
      await page.getByLabel('Theme', { exact: true }).selectOption(theme);
      if (enlarged)
        await page.addStyleTag({
          content: 'html { font-size: 200% !important; }',
        });
      await page.getByLabel('Reference string').fill('1,2,3,1,4,2,5,1,2');
      await page
        .getByRole('button', { name: 'Run simulation', exact: true })
        .click();
      const tile = page.getByRole('button', {
        name: 'Reference 4, page 4: Fault',
        exact: true,
      });
      await tile.focus();
      await page.keyboard.press('Enter');
      await expect(tile).toBeFocused();
      await expect(tile).toHaveAttribute('aria-pressed', 'true');
      await expect(page.getByLabel('Inspected reference')).toContainText(
        'Evicted page: 1.',
      );
      await expect(
        page.getByText('Counts at inspected position', { exact: true }),
      ).toBeVisible();
      expect(
        await page
          .locator('details')
          .filter({ hasText: 'Cumulative hits' })
          .getAttribute('open'),
      ).toBeNull();
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);
      if (width > 1000 && !enlarged) {
        await page.evaluate(async () => {
          await document.fonts.ready;
          window.scrollTo(0, 0);
        });
        const bounds = await page
          .getByRole('list', { name: 'Inspected frames', exact: true })
          .boundingBox();
        expect(bounds!.y + bounds!.height).toBeLessThan(height);
      }
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.screenshot({
        path: test
          .info()
          .outputPath(`kernellab-compact-${theme}-${width}-${enlarged}.png`),
        fullPage: true,
      });
    });
  }
}

for (const theme of ['light', 'dark']) {
  for (const width of [1366, 1336, 1306, 375]) {
    for (const policy of ['fifo', 'lru', 'optimal', 'clock']) {
      test(`frames fit for ${policy} ${theme} ${width}`, async ({ page }) => {
        await page.setViewportSize({ width, height: 768 });
        await page.goto('./#/memory');
        await page.getByLabel('Theme', { exact: true }).selectOption(theme);
        await page.getByLabel('Replacement algorithm').selectOption(policy);
        await page.getByLabel('Reference string').fill('1,2,3,1,4,2,5,1,2');
        await page
          .getByRole('button', { name: 'Run simulation', exact: true })
          .click();
        await page
          .getByRole('button', {
            name: 'Reference 4, page 4: Fault',
            exact: true,
          })
          .click();
        const frames = page.getByRole('list', {
          name: 'Inspected frames',
          exact: true,
        });
        await page.evaluate(async () => {
          await document.fonts.ready;
          window.scrollTo(0, 0);
        });
        const bounds = await frames.boundingBox();
        if (width > 1000) expect(bounds!.y + bounds!.height).toBeLessThan(768);
        expect(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth,
          ),
        ).toBe(true);
        if (policy === 'clock') {
          await expect(frames.getByText(/Reference bit:/)).toHaveCount(3);
          await expect(
            frames.getByText('Current hand', { exact: true }),
          ).toBeVisible();
          const scan = page.getByText('Clock scan details', { exact: true });
          await scan.focus();
          await page.keyboard.press('Enter');
          await expect(
            page.getByRole('list', { name: 'Clock bit-clearing sequence' }),
          ).toBeVisible();
        }
      });
    }
  }
}

for (const width of [1366, 375]) {
  test(`many frames stay bounded at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('./#/memory');
    await page.getByLabel('Theme', { exact: true }).selectOption('dark');
    await page.getByLabel('Number of page frames').fill('15');
    await page
      .getByLabel('Reference string')
      .fill(Array.from({ length: 15 }, (_, i) => i + 1).join(','));
    await page
      .getByRole('button', { name: 'Run simulation', exact: true })
      .click();
    const frames = page.getByRole('list', {
      name: 'Inspected frames',
      exact: true,
    });
    await expect(frames.getByRole('listitem')).toHaveCount(15);
    await expect(
      page.getByRole('button', { name: 'Next frame page', exact: true }),
    ).toHaveCount(0);
    await page.screenshot({
      path: test.info().outputPath(`kernellab-many-frames-${width}.png`),
      fullPage: true,
    });
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
  });
}

import { revealLabDetails } from './disclosures';
import { navigateTo } from './navigation';
import { expect, test } from '@playwright/test';

for (const theme of ['light', 'dark']) {
  for (const width of [375, 1280]) {
    for (const policy of ['fifo', 'clock']) {
      test(`${policy} playback with keyboard: ${theme}, ${width}px`, async ({
        page,
      }) => {
        await page.setViewportSize({ width, height: 1000 });
        await page.goto('./#/memory');
        await page.getByLabel('Theme', { exact: true }).selectOption(theme);
        await page.getByLabel('Replacement algorithm').selectOption(policy);
        const button = (name: string) =>
          page.getByRole('button', { name, exact: true });
        await button('Run simulation').click();
        await revealLabDetails(page, true);
        const inspection = page.getByRole('region', {
          name: 'Frame inspection',
          exact: true,
        });
        const frames = inspection.getByRole('list', {
          name: 'Inspected frames',
        });
        const final = page.getByRole('region', {
          name: 'Completed-run results',
        });
        const metrics = await final.textContent();
        await expect(button('Previous reference')).toBeDisabled();
        await button('Next reference').focus();
        await page.keyboard.press('Enter');
        await expect(button('Next reference')).toBeFocused();
        await expect(button('Reference 0, page 1: Fault')).toHaveAttribute(
          'aria-pressed',
          'true',
        );
        await button('Previous reference').click();
        await expect(frames.getByText('Empty', { exact: true })).toHaveCount(3);
        await page.getByLabel('Playback speed').selectOption('0.5');
        await button('Play').focus();
        await page.keyboard.press('Enter');
        await expect(button('Pause')).toBeFocused();
        await page.keyboard.press('Enter');
        await expect(button('Play')).toBeFocused();
        await button('Reference 3, page 1: Hit').click();
        await button('Next reference').focus();
        await page.keyboard.press('Enter');
        await expect(button('Next reference')).toBeFocused();
        if (policy === 'clock') {
          await expect(frames.getByRole('listitem')).toHaveText([
            'Frame 0Page 4Reference bit: 1Accessed frame · Fault',
            'Frame 1Page 2Reference bit: 0Current hand',
            'Frame 2Page 3Reference bit: 0',
          ]);
        } else {
          await expect(inspection.getByText('Evicted page: 1.')).toBeVisible();
        }
        await button('Play').focus();
        await page.keyboard.press('Enter');
        await expect(button('Pause')).toBeFocused();
        await page.evaluate(() =>
          window.scrollTo({ top: 0, behavior: 'instant' }),
        );
        const scroll = await page.evaluate(() => window.scrollY);
        await expect(button('Play')).toBeDisabled({ timeout: 15000 });
        expect(await page.evaluate(() => window.scrollY)).toBe(scroll);
        await expect(button('Next reference')).toBeDisabled();
        await expect(frames.getByRole('listitem')).toHaveText(
          policy === 'fifo'
            ? [
                'Frame 0Page 4',
                'Frame 1Page 5Accessed frame · Fault',
                'Frame 2Page 3',
              ]
            : [
                'Frame 0Page 4Reference bit: 1Current hand',
                'Frame 1Page 2Reference bit: 0',
                'Frame 2Page 5Reference bit: 1Accessed frame · Fault',
              ],
        );
        expect(await final.textContent()).toBe(metrics);
        expect(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth,
          ),
        ).toBe(true);
        await page.screenshot({
          path: test
            .info()
            .outputPath(`kernellab-playback-${policy}-${theme}-${width}.png`),
          fullPage: true,
        });
        await button('Reset').click();
        await expect(frames.getByText('Empty', { exact: true })).toHaveCount(3);
        await expect(page.getByLabel('Playback speed')).toHaveValue('0.5');
        await button('Play').click();
        await navigateTo(page, 'CPU Scheduling');
        await navigateTo(page, 'Page Replacement');
        await expect(button('Play')).toBeDisabled({ timeout: 15000 });
      });
    }
  }
}

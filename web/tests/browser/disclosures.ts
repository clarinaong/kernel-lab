import type { Page } from '@playwright/test';

/** Open the optional controls/results needed by detailed workflow checks. */
export async function revealLabDetails(page: Page, afterRun = false) {
  if (afterRun) {
    await Promise.race([
      page.getByText('Detailed run metrics', { exact: true }).waitFor(),
      page.getByRole('alert').first().waitFor(),
    ]);
  }
  for (const details of await page
    .locator('details.progressive-disclosure')
    .all()) {
    if ((await details.getAttribute('open')) === null)
      await details.locator(':scope > summary').click();
  }
}

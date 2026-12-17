import { revealLabDetails } from './disclosures';
import { navigateTo } from './navigation';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Locator, type Page } from '@playwright/test';

async function audit(page: Page) {
  const result = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  expect(result.violations).toEqual([]);
}
async function reflow(page: Page) {
  const size = await page.evaluate(() => ({
    width: innerWidth,
    content: document.documentElement.scrollWidth,
  }));
  expect(size.content, JSON.stringify(size)).toBeLessThanOrEqual(size.width);
}
async function tabTo(page: Page, target: Locator) {
  if (
    !(await target.isVisible()) &&
    (await page
      .getByRole('button', { name: 'Open navigation', exact: true })
      .isVisible())
  ) {
    await activate(
      page,
      page.getByRole('button', { name: 'Open navigation', exact: true }),
    );
  }
  for (let index = 0; index < 120; index++) {
    if (await target.evaluate((element) => element === document.activeElement))
      return;
    await page.keyboard.press('Tab');
  }
  throw new Error(`Keyboard could not reach ${await target.ariaSnapshot()}`);
}
async function activate(page: Page, target: Locator) {
  await tabTo(page, target);
  await page.keyboard.press('Enter');
}
async function type(page: Page, target: Locator, value: string) {
  await tabTo(page, target);
  await page.keyboard.press('ControlOrMeta+A');
  await page.keyboard.insertText(value);
}

for (const width of [320, 375, 640, 768, 1280]) {
  for (const theme of ['light', 'dark', 'system'] as const) {
    test(`real learning and comparison results: ${width}px, ${theme}, reduced motion`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.emulateMedia({ reducedMotion: 'reduce', colorScheme: 'dark' });
      for (const route of ['cpu', 'memory', 'experiments']) {
        await page.goto(`./#/${route}`);
        await page.getByLabel('Theme', { exact: true }).selectOption(theme);
        if (route === 'cpu')
          await page.getByLabel('Scheduling algorithm').selectOption('mlfq');
        if (route === 'memory')
          await page.getByLabel('Replacement algorithm').selectOption('clock');
        await page
          .getByRole('button', {
            name:
              route === 'experiments' ? 'Compare algorithms' : 'Run simulation',
            exact: true,
          })
          .click();
        if (route === 'experiments')
          await expect(page.getByLabel('Experiment name')).toBeVisible();
        else
          await expect(
            page.getByText('Simulation complete. Results are available below.'),
          ).toBeVisible();
        if (route === 'cpu') {
          await page.getByText('View timeline data', { exact: true }).click();
          const scroll = page.getByRole('region', {
            name: 'Scrollable CPU timeline',
            exact: true,
          });
          if (
            await scroll.evaluate(
              (element) => element.scrollWidth > element.clientWidth,
            )
          ) {
            await scroll.focus();
            await page.keyboard.press('ArrowRight');
            await expect
              .poll(() => scroll.evaluate((element) => element.scrollLeft))
              .toBeGreaterThan(0);
          }
        }
        await audit(page);
        await reflow(page);
        // Enlarged text supplements the 320px reflow viewport (1280px at 400% zoom).
        await page.evaluate(() => {
          document.documentElement.style.fontSize = '32px';
        });
        await reflow(page);
        await page.evaluate(() => {
          document.documentElement.style.fontSize = '';
        });
      }
    });
  }
}

test('keyboard CPU workflow preserves focus across add/remove, inspection and playback', async ({
  page,
}) => {
  await page.goto('./#/cpu');
  const add = page.getByRole('button', { name: 'Add process', exact: true });
  await activate(page, add);
  await expect(
    page.getByLabel('Identifier', { exact: true }).nth(3),
  ).toBeFocused();
  await page.keyboard.insertText('Keyboard process');
  await activate(
    page,
    page.getByRole('button', { name: 'Remove process 4', exact: true }),
  );
  await expect(
    page.getByLabel('Identifier', { exact: true }).nth(2),
  ).toBeFocused();
  await activate(
    page,
    page.getByRole('button', { name: 'Remove process 2', exact: true }),
  );
  await expect(
    page.getByLabel('Identifier', { exact: true }).nth(1),
  ).toHaveValue('P3');
  await expect(
    page.getByLabel('Identifier', { exact: true }).nth(1),
  ).toBeFocused();
  await activate(
    page,
    page.getByRole('button', { name: 'Run simulation', exact: true }),
  );
  await expect(
    page.getByText('Simulation complete. Results are available below.'),
  ).toBeVisible();
  const next = page.getByRole('button', { name: 'Next event', exact: true });
  await activate(page, next);
  await expect(next).toBeFocused();
  await expect(page.getByLabel('Event navigation announcement')).toContainText(
    'Event 1',
  );
  const selector = page.getByLabel('Inspect trace boundary');
  await tabTo(page, selector);
  await page.keyboard.press('i');
  await page.keyboard.press('Enter');
  await expect(selector).toHaveValue('0');
  await expect(selector).toBeFocused();
  await audit(page);
  await activate(
    page,
    page.getByRole('button', { name: 'Remove process 2', exact: true }),
  );
  await activate(
    page,
    page.getByRole('button', { name: 'Remove process 1', exact: true }),
  );
  await expect(add).toBeFocused();
});

test('keyboard memory workflow supports errors, reference selection and reduced-motion playback', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('./#/memory');
  const frames = page.getByLabel('Number of page frames');
  await type(page, frames, 'bad');
  await activate(
    page,
    page.getByRole('button', { name: 'Run simulation', exact: true }),
  );
  await expect(frames).toHaveAttribute('aria-invalid', 'true');
  await expect(frames).toHaveAccessibleDescription(/Enter whole numbers/);
  await type(page, frames, '3');
  await activate(
    page,
    page.getByRole('button', { name: 'Run simulation', exact: true }),
  );
  await expect(
    page.getByRole('button', { name: 'Play', exact: true }),
  ).toBeEnabled();
  await expect(
    page.getByRole('button', { name: 'Pause', exact: true }),
  ).toHaveCount(0);
  await activate(
    page,
    page.getByRole('button', { name: 'Reference 3, page 1: Hit', exact: true }),
  );
  await expect(
    page.getByRole('button', { name: 'Reference 3, page 1: Hit', exact: true }),
  ).toHaveAttribute('aria-pressed', 'true');
  await activate(page, page.getByRole('button', { name: 'Play', exact: true }));
  await expect(page.getByLabel('Reference navigation announcement')).toHaveText(
    'Playback started',
  );
  await page.keyboard.press('Enter');
  await expect(
    page.getByRole('button', { name: 'Play', exact: true }),
  ).toBeFocused();
  await expect(page.getByLabel('Reference navigation announcement')).toHaveText(
    'Playback paused',
  );
  await audit(page);
  const motion = await page.evaluate(() =>
    [...document.querySelectorAll('*')].every((element) => {
      const css = getComputedStyle(element);
      return (
        css.animationName === 'none' &&
        css.transitionDuration === '0s' &&
        css.scrollBehavior === 'auto'
      );
    }),
  );
  expect(motion).toBe(true);
});

test('comparison validation identifies CPU and memory fields', async ({
  page,
}) => {
  await page.goto('./#/experiments');
  const run = page.getByRole('button', {
    name: 'Compare algorithms',
    exact: true,
  });
  await revealLabDetails(page);
  const overhead = page.getByLabel('Context-switch overhead', { exact: true });
  await overhead.fill('bad');
  await run.click();
  await expect(overhead).toHaveAttribute('aria-invalid', 'true');
  await expect(overhead).toHaveAccessibleDescription(/Enter a whole number/);
  await expect(page.getByRole('alert')).toContainText(
    'Context-switch overhead: Enter a whole number',
  );
  await page.getByLabel('Experiment module').selectOption('memory');
  const references = page.getByLabel('Reference string');
  await references.fill('1,,2');
  await run.click();
  await expect(references).toHaveAttribute('aria-invalid', 'true');
  await expect(references).toHaveAccessibleDescription(
    /Remove leading, trailing, or repeated commas/,
  );
  await audit(page);
});

test('keyboard save, download, open, keep and delete retain useful focus with long names', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 900 });
  await page.goto('./#/experiments');
  await activate(
    page,
    page.getByRole('button', { name: 'Compare algorithms', exact: true }),
  );
  const save = page.getByRole('button', {
    name: 'Save experiment',
    exact: true,
  });
  await expect(save).toBeVisible();
  await activate(page, save);
  const name = page.getByLabel('Experiment name');
  await expect(name).toBeFocused();
  await expect(name).toHaveAttribute('aria-invalid', 'true');
  const long = 'Study' + 'W'.repeat(180);
  await page.keyboard.insertText(long);
  await activate(page, save);
  await expect(
    page.getByText(`Saved “${long}” locally.`, { exact: false }),
  ).toBeVisible();
  const download = page.waitForEvent('download');
  await activate(
    page,
    page.getByRole('button', { name: 'Export JSON', exact: true }),
  );
  expect((await download).suggestedFilename()).toMatch(/\.json$/);
  await activate(
    page,
    page.getByRole('link', { name: 'Saved Experiments', exact: true }),
  );
  await expect(
    page.getByRole('heading', { name: long, exact: true }),
  ).toBeVisible();
  await reflow(page);
  await audit(page);
  const open = page.getByRole('button', { name: `Open ${long}`, exact: true });
  await activate(page, open);
  await expect(
    page.getByRole('heading', { name: 'Experiments', exact: true }),
  ).toBeFocused();
  await activate(
    page,
    page.getByRole('link', { name: 'Saved Experiments', exact: true }),
  );
  const remove = page.getByRole('button', {
    name: `Delete ${long}`,
    exact: true,
  });
  await activate(page, remove);
  const keep = page.getByRole('button', { name: 'Keep record', exact: true });
  await expect(keep).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(remove).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(keep).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(
    page.getByRole('button', { name: 'Confirm delete', exact: true }),
  ).toHaveAccessibleDescription(/This cannot be undone/);
  await page.keyboard.press('Enter');
  await expect(
    page.getByRole('button', {
      name: 'Refresh saved experiments',
      exact: true,
    }),
  ).toBeFocused();
  await expect(
    page.getByText('No saved experiments yet.', { exact: false }),
  ).toBeVisible();
  await audit(page);
});

for (const route of ['', 'about', 'saved', 'missing']) {
  test(`route landmarks and names: ${route || 'home'}`, async ({ page }) => {
    await page.goto(`./#/${route}`);
    await audit(page);
  });
}

test('sweep progress, cancellation and completed charts remain accessible', async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 900 });
  await page.goto('./#/experiments');
  await page.getByLabel('Theme', { exact: true }).selectOption('dark');
  await page.getByLabel('Experiment module').selectOption('memory');
  await revealLabDetails(page);
  await page.getByLabel('Experiment type').selectOption('sweep');
  await page.getByLabel('Workload source').selectOption('generated');
  await revealLabDetails(page);
  await page.getByLabel('Reference count', { exact: true }).fill('40000');
  await page
    .getByRole('button', { name: 'Generate workload', exact: true })
    .click();
  const run = page.getByRole('button', { name: 'Run sweep', exact: true });
  await expect(run).toBeEnabled();
  await run.click();
  await expect(page.getByLabel('Execution progress')).toContainText(
    /references completed/,
  );
  const cancel = page.getByRole('button', {
    name: 'Cancel sweep',
    exact: true,
  });
  await cancel.focus();
  await page.keyboard.press('Enter');
  await expect(
    page.getByRole('button', { name: 'Cancelled', exact: true }),
  ).toBeFocused();
  await audit(page);
  await reflow(page);
  await page.getByLabel('Reference count', { exact: true }).fill('20');
  await page
    .getByRole('button', { name: 'Generate workload', exact: true })
    .click();
  await expect(run).toBeEnabled();
  await run.click();
  await expect(
    page.getByRole('status').filter({ hasText: 'Sweep complete.' }),
  ).toBeVisible();
  await audit(page);
  await reflow(page);
});

test('deleting middle and last saved records focuses a surviving record; refresh retains focus', async ({
  page,
}) => {
  await page.goto('./#/experiments');
  await page
    .getByRole('button', { name: 'Compare algorithms', exact: true })
    .click();
  for (const name of ['First', 'Second', 'Third']) {
    await page.getByLabel('Experiment name').fill(name);
    await page
      .getByRole('button', { name: 'Save experiment', exact: true })
      .click();
    await expect(
      page.getByText(`Saved “${name}” locally.`, { exact: false }),
    ).toBeVisible();
  }
  await navigateTo(page, 'Saved Experiments');
  // The list orders the newest record first.
  await activate(
    page,
    page.getByRole('button', { name: 'Delete Second', exact: true }),
  );
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Enter');
  await expect(
    page.getByRole('button', { name: 'Open First', exact: true }),
  ).toBeFocused();
  await activate(
    page,
    page.getByRole('button', { name: 'Delete First', exact: true }),
  );
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Enter');
  await expect(
    page.getByRole('button', { name: 'Open Third', exact: true }),
  ).toBeFocused();
  const refresh = page.getByRole('button', {
    name: 'Refresh saved experiments',
    exact: true,
  });
  await activate(page, refresh);
  await expect(refresh).toHaveAttribute('aria-disabled', 'false');
  await expect(refresh).toBeFocused();
});

import { revealLabDetails } from './disclosures';
import { navigateTo } from './navigation';
import { expect, test } from '@playwright/test';

type Held = {
  callbacks: (() => void)[];
  release: () => void;
  holding: boolean;
};
for (const module of ['cpu', 'memory'] as const) {
  for (const action of ['edit', 'route'] as const) {
    test(`${module} ignores a real completed worker response after ${action}`, async ({
      page,
    }) => {
      // Delay delivery, not execution: every held payload comes from compiled WASM.
      await page.addInitScript(() => {
        const held: Held = {
          callbacks: [],
          holding: true,
          release() {
            this.holding = false;
            for (const callback of this.callbacks.splice(0)) callback();
          },
        };
        (window as unknown as { held: Held }).held = held;
        const NativeWorker = Worker;
        window.Worker = class extends NativeWorker {
          addEventListener(
            type: string,
            listener: EventListenerOrEventListenerObject | null,
            options?: boolean | AddEventListenerOptions,
          ) {
            if (!listener) return;
            if (type !== 'message') {
              super.addEventListener(type, listener, options);
              return;
            }
            super.addEventListener(
              type,
              (raw: Event) => {
                const event = raw as MessageEvent;
                const deliver = () =>
                  typeof listener === 'function'
                    ? listener.call(this, event)
                    : listener.handleEvent(event);
                if (
                  held.holding &&
                  event.data.status === 'success' &&
                  ['executeCpu', 'executeMemory'].includes(event.data.kind)
                )
                  held.callbacks.push(deliver);
                else deliver();
              },
              options,
            );
          }
        };
      });
      await page.goto(`./#/${module}`);
      await page
        .getByRole('button', { name: 'Run simulation', exact: true })
        .click();
      await expect
        .poll(() =>
          page.evaluate(
            () => (window as unknown as { held: Held }).held.callbacks.length,
          ),
        )
        .toBe(1);
      if (action === 'edit') {
        if (module === 'cpu')
          await page
            .getByRole('group', { name: 'Process 1', exact: true })
            .getByLabel('CPU burst')
            .fill('2');
        else await page.getByLabel('Reference string').fill('0, 0');
      } else {
        await navigateTo(page, 'Overview');
        await navigateTo(
          page,
          module === 'cpu' ? 'CPU Scheduling' : 'Page Replacement',
        );
      }
      await page.evaluate(() =>
        (window as unknown as { held: Held }).held.release(),
      );
      const results = page.getByRole('region', {
        name:
          module === 'cpu' ? 'Completed-run metrics' : 'Completed-run results',
        exact: true,
      });
      await expect(results).not.toBeVisible();
      const run = page.getByRole('button', {
        name: 'Run simulation',
        exact: true,
      });
      await expect(run).toBeEnabled();
      await run.click();
      await revealLabDetails(page, true);
      await expect(results).toBeVisible();
      const metric = module === 'cpu' ? 'Busy time' : 'References';
      await expect(
        results
          .locator('dl')
          .filter({
            has: page.locator('dt').getByText(metric, { exact: true }),
          })
          .locator('dd .numeric-data'),
      ).toHaveText(
        action === 'edit'
          ? module === 'cpu'
            ? '5'
            : '2'
          : module === 'cpu'
            ? '8'
            : '7',
      );
    });
  }
  test(`${module} playback speed changes and input invalidation use deterministic timer boundaries`, async ({
    page,
  }) => {
    await page.clock.install();
    await page.goto(`./#/${module}`);
    await page
      .getByRole('button', { name: 'Run simulation', exact: true })
      .click();
    await revealLabDetails(page, true);
    await expect(
      page.getByRole('button', { name: 'Play', exact: true }),
    ).toBeEnabled();
    await page.clock.pauseAt(new Date(Date.now() + 1000));
    const boundary =
      module === 'cpu'
        ? page.getByLabel('Inspect trace boundary')
        : page.getByRole('button', { name: 'Inspect initial state' });
    await page.getByLabel('Playback speed').selectOption('4');
    await page.getByRole('button', { name: 'Play', exact: true }).click();
    await page.clock.runFor(module === 'cpu' ? 250 : 375);
    if (module === 'cpu') await expect(boundary).toHaveValue('3');
    else
      await expect(
        page.getByRole('button', {
          name: 'Reference 0, page 1: Fault',
          exact: true,
        }),
      ).toHaveAttribute('aria-pressed', 'true');
    await page.getByLabel('Playback speed').selectOption('0.5');
    await page.clock.runFor(module === 'cpu' ? 1999 : 2997);
    if (module === 'cpu') await expect(boundary).toHaveValue('3');
    else
      await expect(
        page.getByRole('button', {
          name: 'Reference 0, page 1: Fault',
          exact: true,
        }),
      ).toHaveAttribute('aria-pressed', 'true');
    await page.clock.runFor(module === 'cpu' ? 1 : 3);
    if (module === 'cpu') await expect(boundary).toHaveValue('4');
    else
      await expect(
        page.getByRole('button', {
          name: 'Reference 1, page 2: Fault',
          exact: true,
        }),
      ).toHaveAttribute('aria-pressed', 'true');
    if (module === 'cpu') {
      await revealLabDetails(page);
      await page.getByLabel('Context-switch overhead').fill('1');
    } else await page.getByLabel('Number of page frames').fill('4');
    await page.clock.runFor(9000);
    await expect(
      page.getByRole('button', { name: 'Play', exact: true }),
    ).toBeDisabled();
    await expect(
      page.getByRole('button', { name: 'Pause', exact: true }),
    ).toHaveCount(0);
    await expect(
      page.getByRole('region', {
        name:
          module === 'cpu' ? 'Completed-run metrics' : 'Completed-run results',
        exact: true,
      }),
    ).not.toBeVisible();
  });
}

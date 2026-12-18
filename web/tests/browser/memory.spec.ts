import { revealLabDetails } from './disclosures';
import { navigateTo } from './navigation';
import { engineReference } from './engine-reference';
import { expect, test } from '@playwright/test';

for (const theme of ['light', 'dark']) {
  for (const width of [375, 1280]) {
    test(`page replacement configuration and native FIFO results: ${theme}, ${width}px`, async ({
      page,
    }) => {
      const workers: string[] = [];
      const wasm: number[] = [];
      const errors: string[] = [];
      page.on('worker', (worker) => workers.push(worker.url()));
      page.on('response', (response) => {
        if (response.url().endsWith('.wasm')) wasm.push(response.status());
      });
      page.on('pageerror', (error) => errors.push(error.message));
      await page.setViewportSize({ width, height: 1000 });
      await page.goto('./#/memory');
      await page.getByLabel('Theme', { exact: true }).selectOption(theme);
      await expect(
        page.getByRole('heading', { name: 'Ready to run' }),
      ).toBeVisible();
      await expect(page.getByRole('table')).toHaveCount(0);
      expect(workers).toHaveLength(0);
      const algorithm = page.getByLabel('Replacement algorithm');
      const frames = page.getByLabel('Number of page frames');
      const references = page.getByLabel('Reference string');
      await expect(algorithm).toHaveValue('fifo');
      await expect(frames).toHaveValue('3');
      await expect(references).toHaveValue('1, 2, 3, 1, 4, 2, 5');
      for (const policy of ['lru', 'optimal', 'clock', 'fifo'])
        await algorithm.selectOption(policy);
      await algorithm.focus();
      await page.keyboard.press('Tab');
      await expect(frames).toBeFocused();
      await page.keyboard.press('Tab');
      await expect(references).toBeFocused();
      await expect(references).toHaveAccessibleDescription(/Page 0 is valid/);
      const run = page.getByRole('button', { name: 'Run simulation' });
      await run.focus();
      await page.keyboard.press('Enter');
      await revealLabDetails(page, true);
      const results = page.getByRole('region', {
        name: 'Completed-run results',
      });
      await expect(results).toBeVisible();
      for (const [label, value] of Object.entries({
        References: '7',
        Hits: '2',
        Faults: '5',
        Evictions: '2',
        'Hit rate': '28.57%',
        'Fault rate': '71.43%',
      })) {
        await expect(
          results
            .locator('dl')
            .filter({
              has: page.locator('dt').getByText(label, { exact: true }),
            })
            .locator('dd .numeric-data'),
        ).toHaveText(value);
      }
      const table = results.getByRole('table', {
        name: 'Final occupied frames',
      });
      await expect(table.getByRole('rowheader')).toHaveText(['0', '1', '2']);
      await expect(table.getByRole('cell')).toHaveText(['4', '5', '3']);
      await expect(
        page.getByRole('status', { name: '', exact: true }),
      ).toHaveText('Simulation complete. Results are available below.');
      const inspection = page.getByRole('region', {
        name: 'Frame inspection',
        exact: true,
      });
      const inspectedFrames = inspection.getByRole('list', {
        name: 'Inspected frames',
      });
      await expect(
        inspectedFrames.getByText('Empty', { exact: true }),
      ).toHaveCount(3);
      const first = inspection.getByRole('button', {
        name: 'Reference 0, page 1: Fault',
        exact: true,
      });
      await first.focus();
      await page.keyboard.press('Enter');
      await expect(first).toBeFocused();
      await expect(first).toHaveAttribute('aria-pressed', 'true');
      await expect(
        inspectedFrames.getByText('Page 1', { exact: true }),
      ).toBeVisible();
      await inspection
        .getByRole('button', { name: 'Reference 3, page 1: Hit', exact: true })
        .click();
      await expect(
        inspection.getByText('Hit · Accessed frame 0.'),
      ).toBeVisible();
      await expect(inspection.getByText('No page was evicted.')).toBeVisible();
      await inspection
        .getByRole('button', {
          name: 'Reference 6, page 5: Fault',
          exact: true,
        })
        .click();
      await expect(inspectedFrames.getByRole('listitem')).toHaveText([
        'Frame 0Page 4',
        'Frame 1Page 5Accessed frame · Fault',
        'Frame 2Page 3',
      ]);
      for (const [label, value] of Object.entries({
        'Cumulative hits': '2',
        'Cumulative faults': '5',
        'Cumulative evictions': '2',
      })) {
        await expect(
          inspection
            .locator('dl')
            .filter({
              has: page.locator('dt').getByText(label, { exact: true }),
            })
            .locator('dd .numeric-data'),
        ).toHaveText(value);
      }
      await inspection
        .getByRole('button', {
          name: 'Reference 0, page 1: Fault',
          exact: true,
        })
        .click();
      await expect(
        inspectedFrames.getByText('Empty', { exact: true }),
      ).toHaveCount(2);
      await inspection
        .getByRole('button', { name: 'Inspect initial state', exact: true })
        .click();
      await expect(
        inspectedFrames.getByText('Empty', { exact: true }),
      ).toHaveCount(3);
      await inspection
        .getByRole('button', {
          name: 'Reference 4, page 4: Fault',
          exact: true,
        })
        .click();
      await expect(inspection.getByText('Evicted page: 1.')).toBeVisible();
      await expect(table.getByRole('cell')).toHaveText(['4', '5', '3']);
      await page.evaluate(async () => {
        window.scrollTo({ top: 0, behavior: 'instant' });
        await new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        );
      });
      await page.screenshot({
        path: test
          .info()
          .outputPath(`kernellab-memory-inspection-${theme}-${width}.png`),
        fullPage: true,
      });
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);
      await references.fill('1,,2');
      await expect(results).toHaveCount(0);
      await expect(inspection).toHaveCount(0);
      await run.click();
      await revealLabDetails(page, true);
      await expect(references).toHaveAttribute('aria-invalid', 'true');
      await expect(page.getByRole('alert')).toContainText(
        'Check the marked fields',
      );
      await expect(references).toHaveValue('1,,2');
      await references.fill('');
      await frames.fill('0');
      await run.click();
      await revealLabDetails(page, true);
      await expect(frames).toHaveAccessibleDescription(
        'Enter a frame count greater than zero.',
      );
      await page.screenshot({
        path: test
          .info()
          .outputPath(`kernellab-memory-error-${theme}-${width}.png`),
        fullPage: true,
      });
      await frames.fill('3');
      await run.click();
      await revealLabDetails(page, true);
      await expect(results).toBeVisible();
      for (const label of [
        'References',
        'Hits',
        'Faults',
        'Evictions',
        'Hit rate',
        'Fault rate',
      ]) {
        await expect(
          results
            .locator('dl')
            .filter({
              has: page.locator('dt').getByText(label, { exact: true }),
            })
            .locator('dd .numeric-data'),
        ).toHaveText(label.includes('rate') ? '0%' : '0');
      }
      await expect(
        page.getByText(
          'No frames are occupied because no pages were referenced.',
        ),
      ).toBeVisible();
      await page.screenshot({
        path: test
          .info()
          .outputPath(`kernellab-memory-empty-${theme}-${width}.png`),
        fullPage: true,
      });
      await expect(
        inspection.getByText(
          'This workload has no references. All frames are empty.',
        ),
      ).toBeVisible();
      await expect(
        inspectedFrames.getByText('Empty', { exact: true }),
      ).toHaveCount(3);
      await frames.fill('9007199254740991');
      await references.fill('0\n1, 0');
      await algorithm.selectOption('clock');
      await run.click();
      await revealLabDetails(page, true);
      await expect(table.getByRole('rowheader')).toHaveText(['0', '1']);
      await expect(table.getByRole('cell')).toHaveText(['0', '1']);
      await expect(inspectedFrames.getByRole('listitem')).toHaveCount(12);
      await inspection
        .getByRole('button', {
          name: 'Reference 0, page 0: Fault',
          exact: true,
        })
        .click();
      await expect(
        inspectedFrames.getByText('Page 0', { exact: true }),
      ).toBeVisible();
      await page
        .getByLabel('Frame page', { exact: true })
        .fill('750599937895083');
      await page
        .getByRole('button', { name: 'Go to frame page', exact: true })
        .click();
      await expect(inspectedFrames.getByRole('listitem')).toHaveCount(7);
      await expect(
        page.getByRole('button', { name: 'Next frame page', exact: true }),
      ).toBeDisabled();
      await page.getByLabel('Frame page', { exact: true }).fill('2');
      await page
        .getByRole('button', { name: 'Go to frame page', exact: true })
        .click();
      const previous = page.getByRole('button', {
        name: 'Previous frame page',
        exact: true,
      });
      await previous.focus();
      await expect(previous).toBeFocused();
      await page.keyboard.press('Enter');
      await expect(previous).toBeDisabled();
      await expect(inspectedFrames.getByRole('listitem')).toHaveCount(12);
      await expect(inspectedFrames.getByRole('listitem').first()).toContainText(
        'Frame 0',
      );
      await expect(inspectedFrames.getByRole('listitem').last()).toContainText(
        'Frame 11',
      );
      await expect(
        page.getByRole('button', { name: 'Next frame page', exact: true }),
      ).toBeEnabled();
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);
      expect(workers).toHaveLength(1);
      expect(wasm).toEqual([200]);
      expect(errors).toEqual([]);
    });
  }
}

test('memory and CPU drafts are independent and are not persisted across page visits', async ({
  page,
}) => {
  await page.goto('./#/memory');
  await page.getByLabel('Number of page frames').fill('5');
  await page.getByLabel('Reference string').fill('0 1');
  await navigateTo(page, 'CPU Scheduling');
  await expect(page.getByLabel('Context-switch overhead')).toHaveValue('0');
  await navigateTo(page, 'Page Replacement');
  await expect(page.getByLabel('Number of page frames')).toHaveValue('3');
  await expect(page.getByLabel('Reference string')).toHaveValue(
    '1, 2, 3, 1, 4, 2, 5',
  );
  await expect(page.getByRole('table')).toHaveCount(0);
});

for (const theme of ['light', 'dark']) {
  for (const width of [375, 1280]) {
    test(`Clock bits, hand and ordered second chances: ${theme}, ${width}px`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 1000 });
      await page.goto('./#/memory');
      await page.getByLabel('Theme', { exact: true }).selectOption(theme);
      await page.getByLabel('Replacement algorithm').selectOption('clock');
      const run = page.getByRole('button', { name: 'Run simulation' });
      await run.click();
      await revealLabDetails(page, true);
      const inspection = page.getByRole('region', {
        name: 'Frame inspection',
        exact: true,
      });
      const frames = inspection.getByRole('list', { name: 'Inspected frames' });
      await expect(
        inspection.getByText('Current hand: frame 0.'),
      ).toBeVisible();
      await expect(frames.getByText('Empty', { exact: true })).toHaveCount(3);
      await expect(
        frames.getByText('Current hand', { exact: true }),
      ).toBeVisible();
      await expect(frames.getByText(/Reference bit:/)).toHaveCount(0);
      await inspection
        .getByRole('button', {
          name: 'Reference 0, page 1: Fault',
          exact: true,
        })
        .click();
      await expect(
        inspection.getByText('Outcome: Insertion at frame 0.'),
      ).toBeVisible();
      await expect(
        inspection.getByText('Current hand: frame 1.'),
      ).toBeVisible();
      await inspection
        .getByRole('button', { name: 'Reference 3, page 1: Hit', exact: true })
        .click();
      await expect(inspection.getByText('Hand before: frame 0.')).toBeVisible();
      await expect(inspection.getByText('Hand after: frame 0.')).toBeVisible();
      const replacement = inspection.getByRole('button', {
        name: 'Reference 4, page 4: Fault',
        exact: true,
      });
      await replacement.focus();
      await page.keyboard.press('Enter');
      await expect(replacement).toBeFocused();
      await expect(
        inspection
          .getByRole('list', { name: 'Clock bit-clearing sequence' })
          .getByRole('listitem'),
      ).toHaveText([
        'Clear reference bit at frame 0.',
        'Clear reference bit at frame 1.',
        'Clear reference bit at frame 2.',
      ]);
      await expect(frames.getByRole('listitem')).toHaveText([
        'Frame 0Page 4Reference bit: 1Accessed frame · Fault',
        'Frame 1Page 2Reference bit: 0Current hand',
        'Frame 2Page 3Reference bit: 0',
      ]);
      await page.evaluate(async () => {
        window.scrollTo({ top: 0, behavior: 'instant' });
        await new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        );
      });
      await page.screenshot({
        path: test.info().outputPath(`kernellab-clock-${theme}-${width}.png`),
        fullPage: true,
      });
      await inspection
        .getByRole('button', {
          name: 'Reference 6, page 5: Fault',
          exact: true,
        })
        .click();
      await expect(frames.getByRole('listitem')).toHaveText([
        'Frame 0Page 4Reference bit: 1Current hand',
        'Frame 1Page 2Reference bit: 0',
        'Frame 2Page 5Reference bit: 1Accessed frame · Fault',
      ]);
      await expect(inspection.getByText('Hand after: frame 0.')).toBeVisible();
      await expect(
        inspection
          .getByRole('list', { name: 'Clock bit-clearing sequence' })
          .getByRole('listitem'),
      ).toHaveText(['Clear reference bit at frame 1.']);
      await inspection
        .getByRole('button', {
          name: 'Reference 0, page 1: Fault',
          exact: true,
        })
        .click();
      await expect(frames.getByText('Empty', { exact: true })).toHaveCount(2);
      await page.getByLabel('Number of page frames').fill('14');
      await expect(inspection).toHaveCount(0);
      await expect(
        page.getByRole('region', { name: 'Clock reference details' }),
      ).toHaveCount(0);
      await page
        .getByLabel('Reference string')
        .fill(Array.from({ length: 13 }, (_, i) => i).join(' '));
      await run.click();
      await revealLabDetails(page, true);

      await page
        .getByRole('button', {
          name: 'Reference 12, page 12: Fault',
          exact: true,
        })
        .click();
      await expect(
        inspection.getByText('Current hand: frame 13.'),
      ).toBeVisible();
      await expect(frames.getByRole('listitem')).toHaveCount(14);
      await expect(
        frames.getByText('Current hand', { exact: true }),
      ).toBeVisible();
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);
    });
  }
}

test('Clock full scan wraps in recorded order across scan pages in the real trace', async ({
  page,
}) => {
  await page.goto('./#/memory');
  await page.getByLabel('Replacement algorithm').selectOption('clock');
  await page.getByLabel('Number of page frames').fill('25');
  const references = [
    ...Array.from({ length: 37 }, (_, i) => i),
    ...Array.from({ length: 13 }, (_, i) => i + 12),
    37,
  ];
  await page.getByLabel('Reference string').fill(references.join(' '));
  await page.getByRole('button', { name: 'Run simulation' }).click();
  await revealLabDetails(page, true);
  await page
    .getByRole('button', { name: 'Reference 50, page 37: Fault', exact: true })
    .click();
  await expect(page.getByText('Hand before: frame 12.')).toBeVisible();
  const sequence = page.getByRole('list', {
    name: 'Clock bit-clearing sequence',
  });
  await expect(sequence.getByRole('listitem')).toHaveCount(12);
  await expect(sequence.getByRole('listitem').first()).toHaveText(
    'Clear reference bit at frame 12.',
  );
  const next = page.getByRole('button', {
    name: 'Next scan page',
    exact: true,
  });
  await next.focus();
  await page.keyboard.press('Enter');
  await expect(next).toBeFocused();
  await expect(sequence).toHaveAttribute('start', '13');
  await expect(sequence.getByRole('listitem').nth(0)).toHaveText(
    'Clear reference bit at frame 24.',
  );
  await expect(sequence.getByRole('listitem').nth(1)).toHaveText(
    'Clear reference bit at frame 0.',
  );
  await next.click();
  await expect(sequence.getByRole('listitem')).toHaveText([
    'Clear reference bit at frame 11.',
  ]);
  await expect(next).toBeDisabled();
});

for (const type of ['fifo', 'lru', 'optimal', 'clock'] as const) {
  test(`arbitrary selection across pages replays authoritative ${type} frames and counts`, async ({
    page,
    baseURL,
  }) => {
    await page.goto('./#/memory');
    const input = {
      algorithm: { type },
      frameCount: 3,
      references: [
        1, 2, 3, 4, 1, 2, 5, 1, 2, 3, 4, 5, 0, 1, 2, 0, 4, 1, 0, 5, 2, 4, 5, 0,
        1,
      ],
    };
    const expected = await engineReference(page, baseURL!, 'memory', input);
    if (expected.status !== 'completed' || !expected.result.events)
      throw new Error('Expected recorded outcomes');
    await page.getByLabel('Replacement algorithm').selectOption(type);
    await page.getByLabel('Reference string').fill(input.references.join(', '));
    await page.getByRole('button', { name: 'Run simulation' }).click();
    await revealLabDetails(page, true);
    const inspection = page.getByRole('region', {
      name: 'Frame inspection',
      exact: true,
    });
    const events = expected.result.events;
    const finalText = await page
      .getByRole('region', { name: 'Completed-run results' })
      .textContent();
    for (const index of [24, 0, 12, 4, 23, 11, 24]) {
      const event = events[index];
      await inspection
        .getByRole('button', {
          name: `Reference ${index}, page ${event.page}: ${event.outcome === 'hit' ? 'Hit' : 'Fault'}`,
          exact: true,
        })
        .click();
      const prefix = events.slice(0, index + 1);
      const frames = new Map<number, number>(),
        bits = new Map<number, boolean>();
      for (const e of prefix) {
        if (e.outcome === 'fault') frames.set(e.frameIndex, e.page);
        for (const frame of e.clock?.clearedFrames ?? [])
          bits.set(frame, false);
        if (e.clock) bits.set(e.frameIndex, e.clock.referenceBit);
      }
      const items = inspection
        .getByRole('list', { name: 'Inspected frames' })
        .getByRole('listitem');
      for (let frame = 0; frame < 3; frame++) {
        await expect(
          items
            .nth(frame)
            .getByText(
              frames.has(frame) ? `Page ${frames.get(frame)}` : 'Empty',
              { exact: true },
            ),
        ).toBeVisible();
        if (type === 'clock' && frames.has(frame))
          await expect(items.nth(frame)).toContainText(
            `Reference bit: ${bits.get(frame) ? '1' : '0'}`,
          );
      }
      for (const [label, value] of [
        ['Cumulative hits', prefix.filter((e) => e.outcome === 'hit').length],
        [
          'Cumulative faults',
          prefix.filter((e) => e.outcome === 'fault').length,
        ],
        [
          'Cumulative evictions',
          prefix.filter((e) => e.evictedPage !== null).length,
        ],
      ] as const) {
        await expect(
          inspection
            .locator('dl')
            .filter({
              has: page.locator('dt').getByText(label, { exact: true }),
            })
            .locator('dd .numeric-data'),
        ).toHaveText(String(value));
      }
      if (event.clock)
        await expect(
          inspection.getByText(
            `Current hand: frame ${event.clock.handAfter}.`,
            { exact: true },
          ),
        ).toBeVisible();
      expect(
        await page
          .getByRole('region', { name: 'Completed-run results' })
          .textContent(),
      ).toBe(finalText);
    }
    await inspection
      .getByRole('button', { name: 'Inspect initial state' })
      .click();
    await expect(
      inspection
        .getByRole('list', { name: 'Inspected frames' })
        .getByText('Empty', { exact: true }),
    ).toHaveCount(3);
  });
}

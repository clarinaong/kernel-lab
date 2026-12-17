import { revealLabDetails } from './disclosures';
import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import {
  memoryExampleConfigurations,
  memoryExamples,
} from '../../src/memory/examples';
import { projectMemory } from '../../src/memory/inspection-state';

// Expected outcomes belong in tests; all results below come from Rust/WASM.
test('curated examples demonstrate counts, recency, future knowledge, Clock and Belady through Rust', async ({
  page,
  baseURL,
}) => {
  const manifest: Record<string, { file: string }> = JSON.parse(
    readFileSync(
      new URL('../../dist/.vite/manifest.json', import.meta.url),
      'utf8',
    ),
  );
  const url = new URL(manifest['src/validation/client.ts'].file, baseURL).href;
  await page.goto('./#/memory');
  const runs = await page.evaluate(
    async ({ url, inputs }) => {
      const {
        ValidationWorkerClient,
      }: typeof import('../../src/validation/client') = await import(url);
      const client = new ValidationWorkerClient();
      try {
        // Learn Mode runs one example at a time; respect the bounded worker queue.
        const results = [];
        for (const input of inputs)
          results.push(
            await client.executeMemory(input, { outputMode: 'trace' }),
          );
        return results;
      } finally {
        client.dispose();
      }
    },
    {
      url,
      inputs: [
        ...memoryExamples.map(
          (example) => memoryExampleConfigurations[example.id],
        ),
        {
          ...memoryExampleConfigurations['fifo-versus-recency'],
          algorithm: { type: 'fifo' as const },
        },
      ],
    },
  );
  const results = runs.map((run) => {
    expect(run.status).toBe('completed');
    if (run.status !== 'completed') throw new Error('Example did not complete');
    expect(run.result.events).toHaveLength(
      run.result.metrics.processedReferences,
    );
    return run.result;
  });
  const [workingSet, recency, optimal, clock, beladyThree, beladyFour, fifo] =
    results;
  expect(
    results.map((result) => [
      result.metrics.faults,
      result.metrics.hits,
      result.metrics.evictions,
    ]),
  ).toEqual([
    [3, 6, 0],
    [4, 1, 1],
    [4, 2, 1],
    [5, 2, 2],
    [9, 3, 6],
    [10, 2, 6],
    [4, 1, 1],
  ]);
  expect(workingSet.events!.map((event) => event.outcome)).toEqual([
    'fault',
    'fault',
    'fault',
    'hit',
    'hit',
    'hit',
    'hit',
    'hit',
    'hit',
  ]);
  expect(workingSet.events!.every((event) => event.evictedPage === null)).toBe(
    true,
  );
  expect(recency.events![3]).toMatchObject({ page: 1, outcome: 'hit' });
  expect(recency.events![4]).toMatchObject({ page: 4, evictedPage: 2 });
  expect(fifo.events![4]).toMatchObject({ page: 4, evictedPage: 1 });
  expect(optimal.events![3]).toMatchObject({ page: 4, evictedPage: 3 });
  expect(
    optimal.events!.slice(4).every((event) => event.outcome === 'hit'),
  ).toBe(true);
  expect(clock.events![4]).toMatchObject({
    page: 4,
    evictedPage: 1,
    clock: {
      handBefore: 0,
      clearedFrames: [0, 1, 2],
      handAfter: 1,
      referenceBit: true,
    },
  });
  expect(clock.events![6]).toMatchObject({
    page: 5,
    evictedPage: 3,
    clock: {
      handBefore: 1,
      clearedFrames: [1],
      handAfter: 0,
      referenceBit: true,
    },
  });
  expect(clock.finalFrames).toEqual([
    { frameIndex: 0, page: 4 },
    { frameIndex: 1, page: 2 },
    { frameIndex: 2, page: 5 },
  ]);
  expect(clock.clock).toEqual({ hand: 0, referenceBits: [true, false, true] });
  const projection = projectMemory(
    clock.events!,
    clock.events!.length - 1,
    true,
  );
  expect([...projection.frames.values()]).toEqual([4, 2, 5]);
  expect(projection.clock?.hand).toBe(0);
  expect([...projection.clock!.referenceBits.values()]).toEqual([
    true,
    false,
    true,
  ]);
  expect(beladyFour.metrics.faults).toBeGreaterThan(beladyThree.metrics.faults);
});

for (const theme of ['light', 'dark']) {
  for (const width of [375, 1280]) {
    test(`page examples load explicitly and remain editable: ${theme}, ${width}px`, async ({
      page,
    }) => {
      const workers: string[] = [];
      const errors: string[] = [];
      page.on('worker', (worker) => workers.push(worker.url()));
      page.on('pageerror', (error) => errors.push(error.message));
      await page.setViewportSize({ width, height: 1000 });
      await page.goto('./#/memory');
      await page.getByLabel('Theme', { exact: true }).selectOption(theme);
      const examples = page.getByRole('region', {
        name: 'Page replacement educational examples',
      });
      const selector = examples.getByLabel('Page replacement example');
      const load = examples.getByRole('button', { name: 'Apply to inputs' });
      const status = examples.getByRole('status', {
        name: 'Example configuration status',
      });
      const results = page.getByRole('region', {
        name: 'Completed-run results',
      });
      const inspection = page.getByRole('region', {
        name: 'Frame inspection',
        exact: true,
      });
      const button = (name: string) =>
        page.getByRole('button', { name, exact: true });
      await expect(examples).toContainText('Examples (optional)');
      await revealLabDetails(page);
      await expect(load).toHaveAccessibleDescription(
        /Applies this preset to Simulation inputs and clears previous results/,
      );
      for (const example of memoryExamples) {
        const configuration = memoryExampleConfigurations[example.id];
        await revealLabDetails(page);
        await selector.selectOption(example.id);
        await expect(
          examples.getByText(example.description, { exact: true }),
        ).toBeVisible();
        await expect(
          examples.getByText(example.observation, { exact: false }),
        ).toBeVisible();
        await selector.focus();
        await page.keyboard.press('Tab');
        await expect(load).toBeFocused();
        await page.keyboard.press('Enter');
        await expect(page.getByLabel('Replacement algorithm')).toBeFocused();
        await expect(status).toHaveText(`Loaded example: ${example.label}.`);
        await expect(results).toHaveCount(0);
        await expect(inspection).toHaveCount(0);
        await expect(button('Play')).toBeDisabled();
        expect(workers).toHaveLength(
          example.id === 'repeated-working-set' ? 0 : 1,
        );
        await expect(page.getByLabel('Replacement algorithm')).toHaveValue(
          configuration.algorithm.type,
        );
        await expect(page.getByLabel('Number of page frames')).toHaveValue(
          String(configuration.frameCount),
        );
        await expect(page.getByLabel('Reference string')).toHaveValue(
          configuration.references.join(', '),
        );
        await page.screenshot({
          path: test
            .info()
            .outputPath(
              `kernellab-memory-example-${example.id}-${theme}-${width}.png`,
            ),
          fullPage: true,
        });
        await button('Run simulation').click();
        await revealLabDetails(page, true);
        await expect(results).toBeVisible();
        await expect(page.getByRole('alert')).toHaveCount(0);
        await expect(
          inspection.getByLabel('Inspected reference'),
        ).toContainText('Before reference 0');
        await button('Next reference').focus();
        await page.keyboard.press('Enter');
        await expect(button('Next reference')).toBeFocused();
        await expect(
          inspection.getByLabel('Inspected reference'),
        ).toContainText('Reference 0 · Page 1');
        if (example.id === 'clock-second-chances') {
          await button('Reference 6, page 5: Fault').click();
          await expect(
            inspection.getByText('Current hand: frame 0.'),
          ).toBeVisible();
          await expect(
            inspection
              .getByRole('list', { name: 'Inspected frames' })
              .getByRole('listitem'),
          ).toHaveText([
            'Frame 0Page 4Reference bit: 1Current hand',
            'Frame 1Page 2Reference bit: 0',
            'Frame 2Page 5Reference bit: 1Accessed frame · Fault',
          ]);
          await button('Reset').click();
        }
        await page.getByLabel('Playback speed').selectOption('0.5');
        await button('Play').click();
        await expect(button('Pause')).toBeVisible();
        expect(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth,
          ),
        ).toBe(true);
        // Loading the following example cancels playback and clears these results.
      }
      await page.getByLabel('Number of page frames').fill('9');
      await expect(status).toHaveText(
        'Modified from example: Belady’s anomaly — 4 frames.',
      );
      await revealLabDetails(page);
      await load.click();
      await expect(page.getByLabel('Number of page frames')).toHaveValue('4');
      await expect(status).toHaveText(
        'Loaded example: Belady’s anomaly — 4 frames.',
      );
      await expect(results).toHaveCount(0);
      expect(workers).toHaveLength(1);
      expect(errors).toEqual([]);
    });
  }
}

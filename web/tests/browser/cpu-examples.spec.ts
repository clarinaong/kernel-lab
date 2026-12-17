import { revealLabDetails } from './disclosures';
import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { cpuExampleConfigurations, cpuExamples } from '../../src/cpu/examples';
import { inspectionState } from '../../src/cpu/inspection-state';

// Test the curated inputs through the emitted worker client and real Rust/WASM.
// Expected events stay here rather than in the example definitions.
test('all curated examples execute in Rust and demonstrate their stated behavior', async ({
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
  await page.goto('./#/cpu');
  const runs = await page.evaluate(
    async ({ url, configurations }) => {
      const {
        ValidationWorkerClient,
      }: typeof import('../../src/validation/client') = await import(url);
      const client = new ValidationWorkerClient();
      try {
        // Learn Mode runs one example at a time; respect the bounded worker queue.
        const results = [];
        for (const configuration of configurations)
          results.push(
            await client.executeCpu(configuration, { outputMode: 'trace' }),
          );
        return results;
      } finally {
        client.dispose();
      }
    },
    {
      url,
      configurations: cpuExamples.map(
        (example) => cpuExampleConfigurations[example.id],
      ),
    },
  );
  const results = runs.map((run, index) => {
    expect(run.status, cpuExamples[index].label).toBe('completed');
    if (run.status !== 'completed')
      throw new Error(`${cpuExamples[index].id} failed`);
    expect(run.result.aggregates.completedProcesses).toBe(
      cpuExampleConfigurations[cpuExamples[index].id].processes.length,
    );
    expect(run.result.trace?.inspection?.changes).toHaveLength(
      run.result.trace!.events.length,
    );
    return run.result;
  });
  const [fcfs, srtf, rr, interruption, boosts] = results;
  expect(
    fcfs.trace!.events.filter((event) => event.type === 'dispatch'),
  ).toEqual([
    { type: 'dispatch', processId: 'P1', time: 0 },
    { type: 'dispatch', processId: 'P2', time: 12 },
    { type: 'dispatch', processId: 'P3', time: 13 },
  ]);
  expect(fcfs.metrics.map((process) => process.waitingTime)).toEqual([
    0, 12, 13,
  ]);
  expect(
    srtf.trace!.events.filter((event) => event.type === 'preemption'),
  ).toEqual([
    { type: 'preemption', processId: 'P1', time: 1, remainingTime: 7 },
    { type: 'preemption', processId: 'P2', time: 2, remainingTime: 3 },
  ]);
  expect(
    srtf
      .trace!.events.filter((event) => event.type === 'dispatch')
      .map((event) => [event.processId, event.time]),
  ).toEqual([
    ['P1', 0],
    ['P2', 1],
    ['P3', 2],
    ['P2', 4],
    ['P1', 7],
  ]);
  expect(
    srtf.metrics.map((process) => [process.responseTime, process.waitingTime]),
  ).toEqual([
    [0, 6],
    [0, 2],
    [0, 0],
  ]);
  expect(rr.aggregates.contextSwitchTime).toBe(5);
  expect(rr.aggregates.contextSwitchCount).toBe(5);
  expect(rr.aggregates.busyTime).toBe(9);
  expect(rr.finalTime).toBe(14);
  expect(
    rr.trace!.intervals.filter((interval) => interval.type === 'contextSwitch'),
  ).toHaveLength(5);
  expect(interruption.trace!.events).toContainEqual({
    type: 'queueLevelChange',
    processId: 'P1',
    time: 2,
    fromQueue: 0,
    toQueue: 1,
    remainingBudget: 4,
  });
  expect(interruption.trace!.events).toContainEqual({
    type: 'priorityPreemption',
    processId: 'P1',
    time: 3,
    remainingTime: 4,
    queueLevel: 1,
    remainingBudget: 3,
  });
  expect(interruption.trace!.events).toContainEqual({
    type: 'queueDispatch',
    processId: 'P1',
    time: 4,
    queueLevel: 1,
    remainingBudget: 3,
  });
  expect(
    interruption.trace!.events.some((event) => event.type === 'priorityBoost'),
  ).toBe(false);
  const trace = boosts.trace!;
  const boostIndex = trace.events.findIndex(
    (event) => event.type === 'priorityBoost',
  );
  expect(trace.events[boostIndex]).toEqual({
    type: 'priorityBoost',
    time: 6,
    queueOrder: ['P2', 'P1'],
    remainingBudget: 2,
  });
  const state = inspectionState(trace.inspection!, boostIndex + 1);
  expect(state.readyQueues).toEqual([[1, 0], []]);
  expect(
    state.processes.map((process) => [
      process.queueLevel,
      process.remainingBudget,
    ]),
  ).toEqual([
    [0, 2],
    [0, 2],
  ]);
});

for (const theme of ['light', 'dark']) {
  for (const width of [375, 1280]) {
    test(`examples load explicitly and remain editable with keyboard: ${theme}, ${width}px`, async ({
      page,
    }) => {
      const workers: string[] = [];
      const errors: string[] = [];
      page.on('worker', (worker) => workers.push(worker.url()));
      page.on('pageerror', (error) => errors.push(error.message));
      await page.setViewportSize({ width, height: 1000 });
      await page.goto('./#/cpu');
      await page.getByLabel('Theme', { exact: true }).selectOption(theme);
      const examples = page.getByRole('region', {
        name: 'CPU educational examples',
      });
      const selector = examples.getByLabel('CPU example');
      const load = examples.getByRole('button', { name: 'Apply to inputs' });
      const status = examples.getByRole('status', {
        name: 'Example configuration status',
      });
      await expect(examples).toContainText('Examples (optional)');
      await revealLabDetails(page);
      await expect(load).toHaveAccessibleDescription(
        /Applies this preset to Simulation inputs and clears previous results/,
      );
      for (const example of cpuExamples) {
        await revealLabDetails(page);
        await selector.selectOption(example.id);
        await expect(
          examples.getByText(example.description, { exact: true }),
        ).toBeVisible();
        await selector.focus();
        await page.keyboard.press('Tab');
        await expect(load).toBeFocused();
        await page.keyboard.press('Enter');
        await expect(page.getByLabel('Scheduling algorithm')).toBeFocused();
        await expect(status).toHaveText(`Loaded example: ${example.label}.`);
        await expect(
          page.getByRole('region', { name: 'Completed-run metrics' }),
        ).toHaveCount(0);
        await expect(page.getByLabel('Scheduling algorithm')).toHaveValue(
          cpuExampleConfigurations[example.id].algorithm.type,
        );
        await page.screenshot({
          path: test
            .info()
            .outputPath(
              `kernellab-example-${example.id}-${theme}-${width}.png`,
            ),
          fullPage: true,
        });
        await page.getByRole('button', { name: 'Run simulation' }).click();
        await revealLabDetails(page, true);
        await expect(
          page.getByRole('region', { name: 'Completed-run metrics' }),
        ).toBeVisible();
        await expect(page.getByRole('alert')).toHaveCount(0);
        await expect(page.getByLabel('Inspect trace boundary')).toHaveValue(
          '0',
        );
        await page
          .getByRole('button', { name: 'Next event', exact: true })
          .click();
        await expect(page.getByLabel('Inspect trace boundary')).toHaveValue(
          '1',
        );
        expect(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth,
          ),
        ).toBe(true);
      }
      // Merely loading the first example did not create a worker; every Run
      // reuses the one owned worker for these small synthetic configurations.
      expect(workers).toHaveLength(1);
      await revealLabDetails(page);
      await page.getByLabel('Priority-boost interval').fill('9');
      await expect(status).toHaveText(
        'Modified from example: MLFQ priority boosts.',
      );
      await revealLabDetails(page);
      await load.click();
      await expect(page.getByLabel('Priority-boost interval')).toHaveValue('6');
      await expect(status).toHaveText('Loaded example: MLFQ priority boosts.');
      expect(errors).toEqual([]);
    });
  }
}

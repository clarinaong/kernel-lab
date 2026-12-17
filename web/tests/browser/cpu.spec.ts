import { revealLabDetails } from './disclosures';
import { engineReference } from './engine-reference';
import { formatMetric } from '../../src/components/metric-format';
import type { CpuWorkload } from '../../src/types/generated/inputs';
import { expect, test, type Page } from '@playwright/test';

async function inspectEvent(page: Page, name: RegExp) {
  const selector = page.getByLabel('Inspect trace boundary');
  const value = await selector
    .getByRole('option', { name })
    .getAttribute('value');
  if (value === null) throw new Error('Expected a recorded event');
  await selector.selectOption(value);
}

for (const theme of ['light', 'dark']) {
  for (const width of [375, 1280]) {
    test(`CPU sample executes through WASM with keyboard controls: ${theme}, ${width}px`, async ({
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
      await page.goto('./#/cpu');
      await page.getByLabel('Theme', { exact: true }).selectOption(theme);
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
      await expect(
        page.getByRole('heading', { name: 'Ready to run' }),
      ).toBeVisible();
      await expect(page.getByRole('table')).toHaveCount(0);
      expect(workers).toHaveLength(0);
      const algorithm = page.getByLabel('Scheduling algorithm');
      await algorithm.selectOption('sjf');
      await expect(algorithm).toHaveValue('sjf');
      await algorithm.selectOption('fcfs');
      await expect(algorithm).toHaveValue('fcfs');
      const first = page.getByRole('group', { name: 'Process 1', exact: true });
      await first.getByLabel('Identifier', { exact: true }).focus();
      await page.keyboard.press('Tab');
      await expect(first.getByLabel('Arrival time')).toBeFocused();
      await page.keyboard.press('Tab');
      await expect(first.getByLabel('CPU burst')).toBeFocused();
      const run = page.getByRole('button', { name: 'Run simulation' });
      await run.focus();
      await expect(run).toBeFocused();
      await page.keyboard.press('Enter');
      await revealLabDetails(page, true);
      const results = page.getByRole('region', {
        name: 'Completed-run metrics',
      });
      await expect(results).toBeVisible();
      await expect(
        page.getByRole('status', { name: '', exact: true }),
      ).toHaveText('Simulation complete. Results are available below.');
      const expected = {
        'Completed processes': '3',
        'Total duration': '8',
        'Busy time': '8',
        'Idle time': '0',
        'Context-switch time': '0',
        'Context switches': '2',
        'CPU utilization': '100%',
        Throughput: '0.38',
        'Mean waiting time': '3',
        'Median waiting time': '4',
        '95th percentile waiting time': '5',
        'Mean turnaround time': '5.67',
        'Median turnaround time': '6',
        '95th percentile turnaround time': '6',
        'Mean response time': '3',
        'Median response time': '4',
        '95th percentile response time': '5',
      };
      for (const [label, value] of Object.entries(expected)) {
        const metric = results.locator('dl').filter({
          has: page.locator('dt').getByText(label, { exact: true }),
        });
        await expect(metric.locator('dd .numeric-data')).toHaveText(value);
      }
      const table = results.getByRole('table');
      await expect(table.getByRole('rowheader')).toHaveText(['P1', 'P2', 'P3']);
      for (const [index, values] of [
        ['5', '5', '0', '0'],
        ['7', '6', '4', '4'],
        ['8', '6', '5', '5'],
      ].entries()) {
        await expect(
          table
            .getByRole('row')
            .nth(index + 1)
            .getByRole('cell'),
        ).toHaveText(values);
      }
      await expect(
        results.getByText('All time values are simulated ticks.'),
      ).toBeVisible();
      const chart = page.getByRole('img', { name: 'CPU execution timeline' });
      await expect(chart).toBeVisible();
      await expect(chart.locator(':scope > g > rect')).toHaveCount(3);
      await expect(chart.locator('[tabindex]')).toHaveCount(0);
      const disclosure = page.getByText('View timeline data', { exact: true });
      await disclosure.focus();
      await page.keyboard.press('Enter');
      const intervalTable = page.getByRole('table', {
        name: 'CPU timeline intervals (simulated ticks, [start, end))',
        exact: true,
      });
      await expect(intervalTable).toBeVisible();
      for (const [index, values] of [
        ['Execution', 'P1', '0', '5', '5'],
        ['Execution', 'P2', '5', '7', '2'],
        ['Execution', 'P3', '7', '8', '1'],
      ].entries())
        await expect(
          intervalTable
            .getByRole('row')
            .nth(index + 1)
            .getByRole('cell'),
        ).toHaveText(values);
      await disclosure.click();
      await expect(intervalTable).toHaveCount(0);
      const viewport = page.getByRole('region', {
        name: 'Scrollable CPU timeline',
      });
      if (width === 375) {
        await viewport.focus();
        await page.keyboard.press('ArrowRight');
        await expect
          .poll(() => viewport.evaluate((element) => element.scrollLeft))
          .toBeGreaterThan(0);
        await viewport.evaluate((element) => {
          element.scrollLeft = 0;
        });
      }
      const inspector = page.getByRole('region', {
        name: 'CPU state inspection',
        exact: true,
      });
      const boundary = inspector.getByLabel('Inspect trace boundary');
      await expect(boundary).toHaveValue('0');
      const states = inspector.getByRole('table', {
        name: 'Process states (simulated ticks)',
      });
      await expect(
        states.getByRole('cell', { name: 'Not arrived', exact: true }),
      ).toHaveCount(3);
      await boundary.selectOption('3');
      await expect(
        inspector.getByRole('list', {
          name: 'Ready queue 0 in dispatch order',
        }),
      ).toHaveText('2 · P2');
      await expect(states.getByRole('row').nth(1).getByRole('cell')).toHaveText(
        ['Running', '4'],
      );
      await expect(
        inspector.getByText('Event 3 · 1 simulated ticks · Arrival · P2', {
          exact: true,
        }),
      ).toBeVisible();
      await expect(
        results
          .locator('dl')
          .filter({
            has: page
              .locator('dt')
              .getByText('Total duration', { exact: true }),
          })
          .locator('dd .numeric-data'),
      ).toHaveText('8');
      const explanations = page.getByRole('region', {
        name: 'Scheduling explanations',
        exact: true,
      });
      await expect(explanations).toContainText(
        'P2 arrives and joins the ready queue. It has 2 ticks',
      );
      await expect(explanations).not.toHaveAttribute('aria-live');
      await explanations.screenshot({
        path: test
          .info()
          .outputPath(`kernellab-explanations-${theme}-${width}.png`),
      });
      await inspector.screenshot({
        path: test
          .info()
          .outputPath(`kernellab-inspection-${theme}-${width}.png`),
      });
      await boundary.selectOption('0');
      expect(workers).toHaveLength(1);
      expect(wasm).toEqual([200]);
      expect(errors).toEqual([]);
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);
      await page.evaluate(async () => {
        window.scrollTo({ top: 0, behavior: 'instant' });
        await new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        );
      });
      await page.screenshot({
        path: test.info().outputPath(`kernellab-cpu-${theme}-${width}.png`),
        fullPage: true,
      });
      await boundary.selectOption('3');
      await revealLabDetails(page);
      await page.getByLabel('Context-switch overhead').fill('1');
      await expect(page.getByRole('table')).toHaveCount(0);
      await expect(page.getByLabel('Inspect trace boundary')).toHaveCount(0);
      await expect(
        page.getByRole('img', { name: 'CPU execution timeline' }),
      ).toHaveCount(0);
      await expect(
        page.getByRole('heading', { name: 'Ready to run' }),
      ).toBeVisible();
      await run.click();
      await expect(page.getByLabel('Inspect trace boundary')).toHaveValue('0');
    });
  }
}

test('Rust semantic errors are associated with controls and empty workloads execute successfully', async ({
  page,
}) => {
  await page.goto('./#/cpu');
  const first = page.getByRole('group', { name: 'Process 1', exact: true });
  await first.getByLabel('CPU burst').fill('');
  await page.getByRole('button', { name: 'Run simulation' }).click();
  await revealLabDetails(page, true);
  await expect(first.getByLabel('CPU burst')).toHaveAttribute(
    'aria-invalid',
    'true',
  );
  await expect(page.getByRole('alert')).toContainText(
    'Check the marked fields',
  );
  await first.getByLabel('CPU burst').fill('0');
  await page.getByRole('button', { name: 'Run simulation' }).click();
  await revealLabDetails(page, true);
  await expect(first.getByLabel('CPU burst')).toHaveAccessibleDescription(
    'Enter a whole number greater than zero.',
  );
  for (let count = 0; count < 3; count++)
    await page
      .getByRole('button', { name: 'Remove process 1', exact: true })
      .click();
  await page.getByRole('button', { name: 'Run simulation' }).click();
  await revealLabDetails(page, true);
  await expect(page.getByText('No processes were submitted.')).toBeVisible();
  await expect(page.getByText('Not available', { exact: true })).toHaveCount(9);
});

for (const scenario of [
  {
    name: 'idle and switching',
    policy: 'fcfs',
    single: false,
    rows: [
      ['Idle', 'Not applicable', '0', '2', '2'],
      ['Execution', 'P1', '2', '5', '3'],
      ['Context switch', 'Not applicable', '5', '6', '1'],
      ['Execution', 'P2', '6', '8', '2'],
    ],
  },
  {
    name: 'SRTF preemption',
    policy: 'srtf',
    single: false,
    rows: [
      ['Execution', 'P1', '0', '1', '1'],
      ['Execution', 'P2', '1', '3', '2'],
      ['Execution', 'P3', '3', '4', '1'],
      ['Execution', 'P1', '4', '8', '4'],
    ],
  },
  {
    name: 'consecutive Round Robin slices',
    policy: 'roundRobin',
    single: true,
    rows: [
      ['Execution', 'P1', '0', '2', '2'],
      ['Execution', 'P1', '2', '4', '2'],
      ['Execution', 'P1', '4', '5', '1'],
    ],
  },
]) {
  test(`timeline reflects Rust ${scenario.name}`, async ({ page }) => {
    await page.goto('./#/cpu');
    await page.getByLabel('Scheduling algorithm').selectOption(scenario.policy);
    if (scenario.single) {
      await page
        .getByRole('button', { name: 'Remove process 3', exact: true })
        .click();
      await page
        .getByRole('button', { name: 'Remove process 2', exact: true })
        .click();
    }
    if (scenario.name === 'idle and switching') {
      await page
        .getByRole('button', { name: 'Remove process 3', exact: true })
        .click();
      const first = page.getByRole('group', { name: 'Process 1', exact: true });
      await first.getByLabel('Arrival time').fill('2');
      await first.getByLabel('CPU burst').fill('3');
      await page
        .getByRole('group', { name: 'Process 2', exact: true })
        .getByLabel('Arrival time')
        .fill('3');
      await revealLabDetails(page);
      await page.getByLabel('Context-switch overhead').fill('1');
    }
    await page.getByRole('button', { name: 'Run simulation' }).click();
    await revealLabDetails(page, true);
    const chart = page.getByRole('img', { name: 'CPU execution timeline' });
    await expect(chart).toBeVisible();
    await expect(chart.locator(':scope > g > rect')).toHaveCount(
      scenario.rows.length,
    );
    await page.getByText('View timeline data', { exact: true }).click();
    const table = page.getByRole('table', {
      name: 'CPU timeline intervals (simulated ticks, [start, end))',
      exact: true,
    });
    await expect(table.getByRole('row')).toHaveCount(scenario.rows.length + 1);
    for (const [index, values] of scenario.rows.entries())
      await expect(
        table
          .getByRole('row')
          .nth(index + 1)
          .getByRole('cell'),
      ).toHaveText(values);
    await page.getByText('View timeline data', { exact: true }).click();
    if (scenario.name === 'idle and switching') {
      const explanations = page.getByRole('region', {
        name: 'Scheduling explanations',
      });
      await inspectEvent(page, /^Event \d+ · 2 ticks · Arrival · P1$/);
      await expect(explanations).toContainText(
        'CPU was idle during [0, 2) simulated ticks',
      );
      await inspectEvent(page, /^Event \d+ · 5 ticks · Context switch start$/);
      await expect(explanations).toContainText('configured overhead is 1 tick');
      await expect(explanations).toContainText('without executing a process');
      await inspectEvent(page, /^Event \d+ · 6 ticks · Context switch end$/);
      await expect(explanations).toContainText(
        'No process is executing at this event',
      );
    }
    if (scenario.name === 'idle and switching') {
      const timeline = page.getByRole('region', {
        name: 'CPU timeline',
        exact: true,
      });
      for (const theme of ['light', 'dark']) {
        await page.getByLabel('Theme', { exact: true }).selectOption(theme);
        for (const width of [375, 1280]) {
          await page.setViewportSize({ width, height: 1000 });
          expect(
            await page.evaluate(
              () => document.documentElement.scrollWidth <= innerWidth,
            ),
          ).toBe(true);
          await timeline.screenshot({
            path: test
              .info()
              .outputPath(`kernellab-timeline-patterns-${theme}-${width}.png`),
          });
        }
      }
    }
  });
}

test('large traces show an explicit display limit while keeping engine metrics', async ({
  page,
}) => {
  await page.goto('./#/cpu');
  await page
    .getByRole('button', { name: 'Remove process 3', exact: true })
    .click();
  await page
    .getByRole('button', { name: 'Remove process 2', exact: true })
    .click();
  await page
    .getByRole('group', { name: 'Process 1', exact: true })
    .getByLabel('CPU burst')
    .fill('1001');
  await page.getByLabel('Scheduling algorithm').selectOption('roundRobin');
  await page.getByLabel('Time quantum', { exact: true }).fill('1');
  await page.getByRole('button', { name: 'Run simulation' }).click();
  await revealLabDetails(page, true);
  await expect(
    page.getByRole('heading', { name: 'Timeline rendering limit exceeded' }),
  ).toBeVisible();
  await expect(page.getByText(/This run has 1,001 intervals/)).toBeVisible();
  await expect(
    page.getByRole('img', { name: 'CPU execution timeline' }),
  ).toHaveCount(0);
  await expect(
    page.getByText('View timeline data', { exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByRole('table', { name: 'Per-process metrics (simulated ticks)' }),
  ).toBeVisible();
});

test('MLFQ inspection shows the engine boost order and reset budgets', async ({
  page,
}) => {
  await page.goto('./#/cpu');
  await page
    .getByRole('button', { name: 'Remove process 3', exact: true })
    .click();
  await page
    .getByRole('group', { name: 'Process 1', exact: true })
    .getByLabel('CPU burst')
    .fill('8');
  const second = page.getByRole('group', { name: 'Process 2', exact: true });
  await second.getByLabel('Arrival time').fill('0');
  await second.getByLabel('CPU burst').fill('8');
  await page.getByLabel('Scheduling algorithm').selectOption('mlfq');
  await revealLabDetails(page);
  await page.getByLabel('Queue quantums').fill('2,4');
  await revealLabDetails(page);
  await page.getByLabel('Priority-boost interval').fill('6');
  await page.getByRole('button', { name: 'Run simulation' }).click();
  await revealLabDetails(page, true);
  const boundary = page.getByLabel('Inspect trace boundary');
  await expect(boundary).toHaveValue('0');
  const boost = boundary.getByRole('option', {
    name: /^Event \d+ · 6 ticks · Priority boost$/,
  });
  const value = await boost.getAttribute('value');
  if (value === null) throw new Error('Expected a recorded priority boost');
  await boundary.selectOption(value);
  await expect(
    page.getByRole('region', { name: 'Scheduling explanations' }),
  ).toContainText('in this order: P2, P1. Each receives 2 ticks of budget');
  const inspector = page.getByRole('region', {
    name: 'CPU state inspection',
    exact: true,
  });
  await expect(
    inspector.getByRole('list', { name: 'Ready queue 0 in dispatch order' }),
  ).toHaveText('2 · P21 · P1');
  await expect(
    inspector.getByText('CPU idle · no running process'),
  ).toBeVisible();
  const table = inspector.getByRole('table');
  await expect(table.getByRole('row').nth(1).getByRole('cell')).toHaveText([
    'Ready',
    '4',
    '0',
    '2',
  ]);
  await expect(table.getByRole('row').nth(2).getByRole('cell')).toHaveText([
    'Ready',
    '6',
    '0',
    '2',
  ]);
});

test('steps through every SRTF event using one cursor, including preemption and simultaneous events', async ({
  page,
}) => {
  const workers: string[] = [];
  page.on('worker', (worker) => workers.push(worker.url()));
  await page.goto('./#/cpu');
  await page.getByLabel('Scheduling algorithm').selectOption('srtf');
  await page.getByRole('button', { name: 'Run simulation' }).click();
  await revealLabDetails(page, true);
  const selector = page.getByLabel('Inspect trace boundary');
  await expect(selector).toHaveValue('0');
  const next = page.getByRole('button', { name: 'Next event' });
  const previous = page.getByRole('button', { name: 'Previous event' });
  const navigation = page.getByRole('region', { name: 'CPU event navigation' });
  const announcement = page.getByRole('status', {
    name: 'Event navigation announcement',
  });
  const table = page.getByRole('table', {
    name: 'Process states (simulated ticks)',
    exact: true,
  });
  const marker = page
    .getByLabel('Inspected time marker')
    .locator('line')
    .first();
  await expect(previous).toBeDisabled();
  await expect(announcement).toBeEmpty();
  const options = await selector.locator('option').allTextContents();
  const count = options.length - 1;
  let arrivalX = '';
  for (let boundary = 1; boundary <= count; boundary++) {
    await next.focus();
    await page.keyboard.press(boundary % 2 ? 'Enter' : 'Space');
    await expect(selector).toHaveValue(String(boundary));
    await expect(
      navigation.getByText(`Event ${boundary} of ${count}`, { exact: true }),
    ).toBeVisible();
    await expect(announcement).toContainText(`Event ${boundary} of ${count}`);
    if (boundary < count) await expect(next).toBeFocused();
    else {
      // Native disabled buttons may blur; navigation must not move focus elsewhere.
      expect(
        await next.evaluate(
          (element) =>
            document.activeElement === element ||
            document.activeElement === document.body,
        ),
      ).toBe(true);
    }
    if (boundary === 1) {
      await expect(table.getByRole('row').nth(1).getByRole('cell')).toHaveText([
        'Ready',
        '5',
      ]);
      arrivalX = (await marker.getAttribute('x1'))!;
    }
    if (boundary === 2) {
      await expect(table.getByRole('row').nth(1).getByRole('cell')).toHaveText([
        'Running',
        '5',
      ]);
      await expect(marker).toHaveAttribute('x1', arrivalX);
    }
    if (options[boundary].includes('Preemption')) {
      await expect(table.getByRole('row').nth(1).getByRole('cell')).toHaveText([
        'Ready',
        '4',
      ]);
      await expect(
        page.getByRole('list', { name: 'Ready queue 0 in dispatch order' }),
      ).toHaveText('2 · P21 · P1');
      await expect(
        page.getByText('Inspected time: 1 simulated ticks'),
      ).toBeVisible();
      const x = Number(await marker.getAttribute('x1'));
      const svg = page.getByRole('img', { name: 'CPU execution timeline' });
      const width = Number(await svg.getAttribute('width'));
      expect((x - 24) / (width - 48)).toBeCloseTo(1 / 8);
    }
  }
  await expect(next).toBeDisabled();
  await expect(
    table.getByRole('cell', { name: 'Completed', exact: true }),
  ).toHaveCount(3);
  for (let boundary = count - 1; boundary >= 0; boundary--) {
    await previous.focus();
    await page.keyboard.press('Enter');
    await expect(selector).toHaveValue(String(boundary));
    if (boundary > 0) await expect(previous).toBeFocused();
    else
      expect(
        await previous.evaluate(
          (element) =>
            document.activeElement === element ||
            document.activeElement === document.body,
        ),
      ).toBe(true);
    if (boundary === 2)
      await expect(table.getByRole('row').nth(1).getByRole('cell')).toHaveText([
        'Running',
        '5',
      ]);
  }
  await expect(previous).toBeDisabled();
  await expect(announcement).toHaveText('Initial state');
  await expect(
    table.getByRole('cell', { name: 'Not arrived', exact: true }),
  ).toHaveCount(3);
  await selector.selectOption('2');
  await next.click();
  await expect(selector).toHaveValue('3');
  await previous.click();
  await expect(selector).toHaveValue('2');
  await expect(
    page.getByRole('heading', { name: 'Completed-run metrics' }),
  ).toBeVisible();
  expect(workers).toHaveLength(1);
  for (const theme of ['light', 'dark']) {
    await page.getByLabel('Theme', { exact: true }).selectOption(theme);
    for (const width of [375, 1280]) {
      await page.setViewportSize({ width, height: 1000 });
      await next.focus();
      await page.keyboard.press('Enter');
      await expect(next).toBeFocused();
      await page.locator('.module-visualization').screenshot({
        path: test
          .info()
          .outputPath(`kernellab-stepping-${theme}-${width}.png`),
      });
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);
    }
  }
  await page.getByRole('button', { name: 'Run simulation' }).click();
  await revealLabDetails(page, true);
  await expect(selector).toHaveValue('0');
  await expect(previous).toBeDisabled();
  await next.click();
  await revealLabDetails(page);
  await page.getByLabel('Context-switch overhead').fill('1');
  await expect(next).toBeDisabled();
  await expect(previous).toBeDisabled();
});

for (const theme of ['light', 'dark']) {
  for (const width of [375, 1280]) {
    test(`plays, pauses, resets, and completes a real trace: ${theme}, ${width}px`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 1000 });
      await page.clock.install();
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await page.goto('./#/cpu');
      await page.getByLabel('Theme', { exact: true }).selectOption(theme);
      await page.getByLabel('Scheduling algorithm').selectOption('srtf');
      await page.getByRole('button', { name: 'Run simulation' }).click();
      await revealLabDetails(page, true);
      const selector = page.getByLabel('Inspect trace boundary');
      await expect(selector).toHaveValue('0');
      const position = () => selector.inputValue();
      const play = page.getByRole('button', { name: 'Play', exact: true });
      const pause = page.getByRole('button', { name: 'Pause', exact: true });
      const reset = page.getByRole('button', { name: 'Reset', exact: true });
      const announcement = page.getByRole('status', {
        name: 'Event navigation announcement',
      });
      const metrics = page.getByRole('region', {
        name: 'Completed-run metrics',
      });
      const metricsText = await metrics.textContent();
      await play.focus();
      await page.keyboard.press('Enter');
      await expect(pause).toBeFocused();
      await expect(announcement).toHaveText('Playback started');
      await expect(selector).not.toHaveValue('0');
      await page.keyboard.press('Space');
      await expect(play).toBeFocused();
      const pausedAt = await position();
      await expect(announcement).toHaveText('Playback paused');
      await page.clock.runFor(1950);
      await expect(selector).toHaveValue(pausedAt);
      await page.keyboard.press('Enter');
      await expect(pause).toBeFocused();
      await expect.poll(position).not.toBe(pausedAt);
      await reset.click();
      await expect(selector).toHaveValue('0');
      await expect(play).toBeEnabled();
      await expect(announcement).toHaveText('Playback reset. Initial state');
      const count = (await selector.locator('option').count()) - 1;
      await selector.selectOption(String(count - 1));
      await play.focus();
      await page.keyboard.press('Space');
      await expect(selector).toHaveValue(String(count));
      await expect(play).toBeDisabled();
      await expect(announcement).toHaveText('Playback completed');
      await expect(metrics).toHaveText(metricsText!);
      await reset.click();
      await expect(selector).toHaveValue('0');
      await play.focus();
      await page.keyboard.press('Enter');
      await expect(pause).toBeFocused();
      await page.locator('.module-visualization').screenshot({
        path: test
          .info()
          .outputPath(`kernellab-playback-${theme}-${width}.png`),
      });
      await page.keyboard.press('Space');
      await expect(play).toBeFocused();
      const speed = page.getByRole('combobox', { name: 'Playback speed' });
      await expect(speed).toHaveValue('1');
      await expect(speed).toHaveAccessibleDescription(
        '1× advances one simulated tick per second. Next event steps through individual decisions.',
      );
      await speed.focus();
      await page.keyboard.press('2');
      await page.keyboard.press('Enter');
      await expect(speed).toHaveValue('2');
      await expect(speed).toBeFocused();
      await reset.click();
      await expect(speed).toHaveValue('2');
      await play.click();
      await expect(pause).toBeVisible();
      await expect.poll(position).not.toBe('0');
      await pause.click();
      await expect(play).toBeFocused();
      await speed.focus();
      await page.locator('.module-visualization').screenshot({
        path: test.info().outputPath(`kernellab-speed-${theme}-${width}.png`),
      });

      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);
    });
  }
}

for (const policy of ['fcfs', 'sjf', 'srtf', 'roundRobin', 'mlfq']) {
  test(`explanations follow native ${policy} events`, async ({ page }) => {
    await page.goto('./#/cpu');
    await page.getByLabel('Scheduling algorithm').selectOption(policy);
    await page.getByRole('button', { name: 'Run simulation' }).click();
    await revealLabDetails(page, true);
    const explanations = page.getByRole('region', {
      name: 'Scheduling explanations',
    });
    await expect(explanations).toContainText(
      'No trace events have been applied yet',
    );
    await inspectEvent(page, /^Event \d+ · 0 ticks · Dispatch · P1$/);
    await expect(explanations).toContainText(
      'P1 starts CPU execution for the first time. It has 5 ticks remaining.',
    );
    if (policy === 'fcfs' || policy === 'sjf') {
      await inspectEvent(page, /^Event \d+ · 5 ticks · Completion · P1$/);
      await expect(explanations).toContainText('P1 completes its CPU burst');
    }
    if (policy === 'srtf') {
      await inspectEvent(page, /^Event \d+ · 1 ticks · Preemption · P1$/);
      await expect(explanations).toContainText(
        'P1 is preempted with 4 ticks remaining',
      );
      await inspectEvent(page, /^Event \d+ · 2 ticks · Arrival · P3$/);
      await expect(explanations).toContainText(
        'P3 arrives and joins the ready queue',
      );
      await expect(explanations).not.toContainText('is preempted');
      await expect(
        page
          .getByRole('table', {
            name: 'Process states (simulated ticks)',
            exact: true,
          })
          .getByRole('row')
          .nth(2)
          .getByRole('cell'),
      ).toHaveText(['Running', '1']);
      await inspectEvent(page, /^Event \d+ · 4 ticks · Dispatch · P1$/);
      await expect(explanations).toContainText(
        'P1 resumes CPU execution. It has 4 ticks remaining.',
      );
    }
    if (policy === 'roundRobin') {
      await inspectEvent(page, /^Event \d+ · 2 ticks · Arrival · P3$/);
      await expect(explanations).not.toContainText('P1 exhausts');
      await inspectEvent(
        page,
        /^Event \d+ · 2 ticks · Quantum expiration · P1$/,
      );
      await expect(explanations).toContainText(
        'P1 exhausts its quantum of 2 ticks with 3 ticks remaining',
      );
      await inspectEvent(page, /^Event \d+ · 5 ticks · Dispatch · P1$/);
      await expect(explanations).toContainText('P1 resumes CPU execution');
    }
    if (policy === 'mlfq') {
      await inspectEvent(
        page,
        /^Event \d+ · 2 ticks · Quantum expiration · P1$/,
      );
      await expect(explanations).toContainText(
        'recorded queue is 0 and its budget is 0 ticks at this event',
      );
      await expect(explanations).not.toContainText('is demoted');
      await inspectEvent(
        page,
        /^Event \d+ · 2 ticks · Queue level change · P1$/,
      );
      await expect(explanations).toContainText(
        'P1 is demoted from queue 0 to queue 1. Its new budget is 4 ticks',
      );
    }
    await page.getByRole('button', { name: 'Reset', exact: true }).click();
    await expect(explanations).toContainText(
      'No trace events have been applied yet',
    );
    await revealLabDetails(page);
    await page.getByLabel('Context-switch overhead').fill('1');
    await expect(explanations).toHaveCount(0);
  });
}

test('MLFQ explains preserved budgets from a higher-priority arrival', async ({
  page,
}) => {
  await page.goto('./#/cpu');
  await page
    .getByRole('button', { name: 'Remove process 3', exact: true })
    .click();
  await page
    .getByRole('group', { name: 'Process 1', exact: true })
    .getByLabel('CPU burst')
    .fill('10');
  const second = page.getByRole('group', { name: 'Process 2', exact: true });
  await second.getByLabel('Arrival time').fill('3');
  await second.getByLabel('CPU burst').fill('1');
  await page.getByLabel('Scheduling algorithm').selectOption('mlfq');
  await revealLabDetails(page);
  await page.getByLabel('Queue quantums').fill('2,4');
  await page.getByRole('button', { name: 'Run simulation' }).click();
  await revealLabDetails(page, true);
  await inspectEvent(page, /^Event \d+ · 3 ticks · Priority preemption · P1$/);
  await expect(
    page.getByRole('region', { name: 'Scheduling explanations' }),
  ).toContainText(
    'Higher-priority ready work preempts P1. It has 7 ticks remaining in queue 1 with 3 ticks of preserved budget',
  );
});

for (const type of ['fcfs', 'sjf', 'srtf', 'roundRobin', 'mlfq'] as const) {
  test(`accessible timeline and arbitrary inspection agree with recorded ${type} output`, async ({
    page,
    baseURL,
  }) => {
    await page.goto('./#/cpu');
    const input: CpuWorkload = {
      processes: [
        { id: 'P1', arrivalTime: 0, cpuBurst: 5 },
        { id: 'P2', arrivalTime: 0, cpuBurst: 2 },
        { id: 'P3', arrivalTime: 1, cpuBurst: 1 },
      ],
      contextSwitchOverhead: 1,
      algorithm:
        type === 'roundRobin'
          ? { type, timeQuantum: 2 }
          : type === 'mlfq'
            ? { type, timeQuantums: [2, 4], priorityBoostInterval: 4 }
            : { type },
    };
    const expected = await engineReference(page, baseURL!, 'cpu', input);
    if (expected.status !== 'completed' || !expected.result.trace?.inspection)
      throw new Error('Expected authoritative trace');
    const trace = expected.result.trace,
      history = trace.inspection!;
    await page.getByLabel('Scheduling algorithm').selectOption(type);
    await page
      .getByRole('group', { name: 'Process 2', exact: true })
      .getByLabel('Arrival time')
      .fill('0');
    await page
      .getByRole('group', { name: 'Process 3', exact: true })
      .getByLabel('Arrival time')
      .fill('1');
    await revealLabDetails(page);
    await page.getByLabel('Context-switch overhead').fill('1');
    if (type === 'mlfq') {
      await revealLabDetails(page);
      await page.getByLabel('Queue quantums', { exact: true }).fill('2, 4');
      await revealLabDetails(page);
      await page
        .getByLabel('Priority-boost interval', { exact: true })
        .fill('4');
    }
    await page
      .getByRole('button', { name: 'Run simulation', exact: true })
      .click();
    await revealLabDetails(page, true);
    const selector = page.getByLabel('Inspect trace boundary');
    await expect(selector).toBeVisible();
    await page.getByText('View timeline data', { exact: true }).click();
    const intervals = page.getByRole('table', {
      name: 'CPU timeline intervals (simulated ticks, [start, end))',
      exact: true,
    });
    await expect(intervals.locator('tbody tr')).toHaveCount(
      trace.intervals.length,
    );
    for (const [index, interval] of trace.intervals.entries()) {
      await expect(
        intervals.locator('tbody tr').nth(index).getByRole('cell'),
      ).toHaveText([
        interval.type === 'execution'
          ? 'Execution'
          : interval.type === 'idle'
            ? 'Idle'
            : 'Context switch',
        interval.type === 'execution' ? interval.processId : 'Not applicable',
        String(interval.start),
        String(interval.end),
        String(interval.end - interval.start),
      ]);
    }
    // Reconstruct only explicit recorded replacements/splices, never dispatch choices.
    const states = [structuredClone(history.initial)];
    for (const change of history.changes) {
      const state = structuredClone(states.at(-1)!);
      state.cpu = change.cpu;
      for (const process of change.processes)
        state.processes[process.processIndex] = process;
      for (const queue of change.readyQueueChanges)
        state.readyQueues[queue.queueLevel].splice(
          queue.start,
          queue.deleteCount,
          ...queue.insert,
        );
      states.push(state);
    }
    const boundaries = [
      ...new Set([
        states.length - 1,
        0,
        Math.floor(states.length / 2),
        ...trace.events.flatMap((event, i) =>
          [
            'dispatch',
            'preemption',
            'quantumExpiration',
            'priorityBoost',
            'queueLevelChange',
            'contextSwitchStart',
            'contextSwitchEnd',
          ].includes(event.type)
            ? [i + 1]
            : [],
        ),
        1,
      ]),
    ];
    const table = page.getByRole('table', {
      name: 'Process states (simulated ticks)',
      exact: true,
    });
    const labels = {
      notArrived: 'Not arrived',
      ready: 'Ready',
      running: 'Running',
      completed: 'Completed',
    };
    for (const boundary of boundaries) {
      await selector.selectOption(String(boundary));
      for (const [index, process] of states[boundary].processes.entries())
        await expect(
          table.locator('tbody tr').nth(index).getByRole('cell'),
        ).toHaveText([
          labels[process.state],
          String(process.remainingTime),
          ...(type === 'mlfq'
            ? [
                formatMetric(process.queueLevel, { format: 'count' }),
                formatMetric(process.remainingBudget, { format: 'count' }),
              ]
            : []),
        ]);
      for (const [level, queue] of states[boundary].readyQueues.entries()) {
        const list = page.getByRole('list', {
          name: `Ready queue ${level} in dispatch order`,
          exact: true,
        });
        if (queue.length)
          await expect(list.getByRole('listitem')).toHaveText(
            queue.map((index) => `${index + 1} · ${input.processes[index].id}`),
          );
        else await expect(list).toHaveCount(0);
      }
    }
    const metrics = page.getByRole('region', { name: 'Completed-run metrics' });
    const switches = metrics.locator('dl').filter({
      has: page.locator('dt').getByText('Context-switch time', { exact: true }),
    });
    await expect(switches.locator('dd .numeric-data')).toHaveText(
      formatMetric(expected.result.aggregates.contextSwitchTime, {
        format: 'ticks',
      }),
    );
  });
}

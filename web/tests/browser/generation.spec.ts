import { revealLabDetails } from './disclosures';
import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';

function clientEntry(baseURL: string): string {
  const manifest = JSON.parse(
    readFileSync(
      new URL('../../dist/.vite/manifest.json', import.meta.url),
      'utf8',
    ),
  ) as Record<string, { file: string }>;
  return new URL(manifest['src/validation/client.ts'].file, baseURL).href;
}

test('real worker generators reproduce native golden cases, metadata, empty outputs and allocation errors', async ({
  page,
  baseURL,
}) => {
  await page.goto('./');
  const result = await page.evaluate(async (url) => {
    const {
      ValidationWorkerClient,
    }: typeof import('../../src/validation/client') = await import(url);
    const client = new ValidationWorkerClient();
    try {
      const cpuConfig = {
        seed: 42,
        processCount: 6,
        maxArrivalTime: 20,
        minCpuBurst: 1,
        maxCpuBurst: 9,
      };
      const cpu = await client.generateCpu(cpuConfig);
      const presetConfig = {
        preset: 'mixedBurstLengths' as const,
        seed: 42,
        processCount: 7,
      };
      const preset = await client.generateCpuPreset(presetConfig);
      const uniform = await client.generateMemory({
        seed: 42,
        referenceCount: 12,
        pageCount: 10,
      });
      const sequential = await client.generateMemoryPattern({
        type: 'sequential',
        referenceCount: 7,
        pageCount: 3,
        startingPage: 2,
      });
      const repeated = await client.generateMemoryPattern({
        type: 'repeated',
        referenceCount: 7,
        pattern: [4, 0, 4],
      });
      const localityConfig = {
        seed: 42,
        referenceCount: 12,
        pageCount: 20,
        workingSetSize: 4,
        phaseLength: 5,
        hotAccessPercentage: 80,
      };
      const locality = await client.generateMemoryLocality(localityConfig);
      const second = await client.generateMemoryLocality(localityConfig);
      const cpuSecond = await client.generateCpu(cpuConfig);
      const presetSecond = await client.generateCpuPreset(presetConfig);
      const presets = await Promise.all(
        (
          [
            'cpuBoundBatch',
            'mixedBurstLengths',
            'shortJobHeavy',
            'longJobHeavy',
            'burstyArrivals',
          ] as const
        ).map((preset) =>
          client.generateCpuPreset({ preset, seed: 42, processCount: 0 }),
        ),
      );
      const empty = await Promise.all([
        client.generateCpu({ ...cpuConfig, processCount: 0 }),
        client.generateMemory({ seed: 42, referenceCount: 0, pageCount: 10 }),
        client.generateMemoryPattern({
          type: 'sequential',
          referenceCount: 0,
          pageCount: 3,
          startingPage: 2,
        }),
        client.generateMemoryPattern({
          type: 'repeated',
          referenceCount: 0,
          pattern: [1],
        }),
        client.generateMemoryLocality({ ...localityConfig, referenceCount: 0 }),
      ]);
      const limits = await Promise.all([
        client.generateCpu({ ...cpuConfig, processCount: 10001 }),
        client.generateCpuPreset({ ...presetConfig, processCount: 10001 }),
        client.generateMemory({
          seed: 42,
          referenceCount: 100001,
          pageCount: 10,
        }),
        client.generateMemoryPattern({
          type: 'repeated',
          referenceCount: 100001,
          pattern: [1],
        }),
        client.generateMemoryPattern({
          type: 'repeated',
          referenceCount: 1,
          pattern: new Array<number>(100001).fill(1),
        }),
        client.generateMemoryLocality({
          ...localityConfig,
          referenceCount: 100001,
        }),
      ]);
      return {
        cpu,
        cpuSecond,
        preset,
        presetSecond,
        uniform,
        sequential,
        repeated,
        locality,
        second,
        presets,
        empty,
        limits,
      };
    } finally {
      client.dispose();
    }
  }, clientEntry(baseURL!));
  expect(result.cpu).toEqual(result.cpuSecond);
  expect(result.preset).toEqual(result.presetSecond);
  expect(result.locality).toEqual(result.second);
  if (
    result.cpu.status !== 'completed' ||
    result.preset.status !== 'completed' ||
    result.uniform.status !== 'completed' ||
    result.sequential.status !== 'completed' ||
    result.repeated.status !== 'completed' ||
    result.locality.status !== 'completed'
  )
    throw new Error('Expected materialized workloads');
  expect(
    result.cpu.result.processes.map((p) => [p.arrivalTime, p.cpuBurst]),
  ).toEqual([
    [11, 7],
    [20, 7],
    [0, 1],
    [11, 1],
    [10, 4],
    [4, 9],
  ]);
  expect(result.cpu.result.generatorVersion).toBe('cpu-chacha8-v1');
  expect(
    result.preset.result.processes.map((p) => [p.arrivalTime, p.cpuBurst]),
  ).toEqual([
    [87, 100],
    [1, 3],
    [86, 46],
    [75, 34],
    [28, 95],
    [58, 16],
    [26, 56],
  ]);
  expect(result.preset.result.presetVersion).toBe('cpu-presets-v1');
  expect(result.uniform.result.references).toEqual([
    9, 9, 2, 2, 2, 5, 3, 3, 9, 4, 6, 5,
  ]);
  expect(result.uniform.result.generatorVersion).toBe(
    'memory-uniform-chacha8-v1',
  );
  expect(result.sequential.result.references).toEqual([2, 0, 1, 2, 0, 1, 2]);
  expect(result.repeated.result.references).toEqual([4, 0, 4, 4, 0, 4, 4]);
  expect(result.repeated.result.generatorVersion).toBe('memory-patterns-v1');
  expect(result.locality.result.references).toEqual([
    2, 18, 19, 17, 6, 15, 15, 15, 12, 9, 5, 4,
  ]);
  expect(result.locality.result.generatorVersion).toBe(
    'memory-locality-chacha8-v1',
  );
  expect(result.locality.result.pattern).toBe('localityHeavy');
  for (const response of [...result.presets, ...result.empty]) {
    expect(response.status).toBe('completed');
    if (response.status === 'completed')
      expect(
        'processes' in response.result
          ? response.result.processes
          : response.result.references,
      ).toEqual([]);
  }
  for (const response of result.limits) {
    expect(response.status).toBe('failed');
    expect(response).not.toHaveProperty('result');
  }
});

for (const theme of ['light', 'dark']) {
  for (const width of [375, 1280]) {
    test(`generated CPU preset and locality comparisons: ${theme}, ${width}px`, async ({
      page,
    }, testInfo) => {
      const errors: string[] = [];
      page.on('pageerror', (error) => errors.push(error.message));
      await page.setViewportSize({ width, height: 1000 });
      await page.goto('./#/experiments');
      await page.getByLabel('Theme', { exact: true }).selectOption(theme);
      await page.getByLabel('Workload source').selectOption('generated');
      await revealLabDetails(page);
      const compare = page.getByRole('button', { name: 'Compare algorithms' });
      const generate = page.getByRole('button', { name: 'Generate workload' });
      await expect(compare).toBeDisabled();
      await expect(page.getByLabel('CPU workload')).toHaveValue(
        'mixedBurstLengths',
      );
      await expect(page.getByLabel('Seed', { exact: true })).toHaveValue('42');
      await expect(page.getByLabel('Process count')).toHaveValue('100');
      await generate.focus();
      await page.keyboard.press('Enter');
      const preview = page.getByRole('region', { name: 'Generated workload' });
      await expect(preview.getByText('Total: 100 processes.')).toBeVisible();
      await expect(
        preview.getByText('Preview: entries 1–12 of 100, in generation order.'),
      ).toBeVisible();
      await expect(
        preview.getByRole('row', { name: 'P1 87 100', exact: true }),
      ).toBeVisible();
      await expect(preview.getByRole('row')).toHaveCount(13);
      await preview
        .getByText('Reproducibility details', { exact: true })
        .click();
      await expect(
        preview.getByText('Generator version: cpu-chacha8-v1'),
      ).toBeVisible();
      await expect(
        preview.getByText('Preset version: cpu-presets-v1'),
      ).toBeVisible();
      const before = (await preview.textContent())!;
      await generate.click();
      await expect(preview).toHaveText(before);
      await expect(
        page.getByRole('table', {
          name: 'CPU algorithm comparison',
          exact: true,
        }),
      ).toHaveCount(0);
      await compare.click();
      await expect(page.getByRole('status')).toHaveText(
        'Comparison complete. All algorithms succeeded.',
      );
      await expect(
        page
          .getByRole('table', { name: 'CPU algorithm comparison', exact: true })
          .getByRole('row'),
      ).toHaveCount(3);
      await page
        .getByText('Comparison workload and settings snapshot', { exact: true })
        .click();
      await expect(page.getByText('Total: 100 processes.')).toHaveCount(2);
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);
      await page.screenshot({
        path: testInfo.outputPath('generated-cpu.png'),
        fullPage: true,
      });
      await revealLabDetails(page);
      await page.getByLabel('Context-switch overhead').fill('1');
      await expect(
        page.getByRole('table', {
          name: 'CPU algorithm comparison',
          exact: true,
        }),
      ).toHaveCount(0);
      await expect(compare).toBeEnabled();
      await revealLabDetails(page);
      await page.getByLabel('Seed', { exact: true }).fill('43');
      await expect(compare).toBeDisabled();
      await page.getByLabel('Experiment module').selectOption('memory');
      await page.getByLabel('Workload source').selectOption('generated');
      await revealLabDetails(page);
      await page.getByLabel('Memory pattern').selectOption('localityHeavy');
      await page.getByLabel('Reference count').fill('12');
      await page.getByLabel('Page count', { exact: true }).fill('20');
      await revealLabDetails(page);
      await page.getByLabel('Working-set size').fill('4');
      await revealLabDetails(page);
      await page.getByLabel('Phase length', { exact: true }).fill('5');
      await generate.click();
      await expect(
        preview.getByLabel('Generated reference preview'),
      ).toHaveText('2, 18, 19, 17, 6, 15, 15, 15, 12, 9, 5, 4');
      await preview
        .getByText('Reproducibility details', { exact: true })
        .click();
      await expect(
        preview.getByText('Generator version: memory-locality-chacha8-v1'),
      ).toBeVisible();
      await compare.click();
      await expect(page.getByRole('status')).toHaveText(
        'Comparison complete. All algorithms succeeded.',
      );
      await expect(
        page
          .getByRole('table', {
            name: 'Page replacement algorithm comparison',
            exact: true,
          })
          .getByRole('row'),
      ).toHaveCount(3);
      await expect(
        page.locator('figure').getByRole('application'),
      ).toBeVisible();
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);
      await page.screenshot({
        path: testInfo.outputPath('generated-memory.png'),
        fullPage: true,
      });
      expect(errors).toEqual([]);
    });
  }
}

test('real generator validation errors appear beside controls and empty generation can compare', async ({
  page,
}) => {
  await page.goto('./#/experiments');
  await page.getByLabel('Workload source').selectOption('generated');
  await revealLabDetails(page);
  await page.getByLabel('Process count').fill('10001');
  await page.getByRole('button', { name: 'Generate workload' }).click();
  await expect(page.getByLabel('Process count')).toHaveAttribute(
    'aria-invalid',
    'true',
  );
  await expect(
    page.getByText('Use at most 10,000 generated processes.'),
  ).toBeVisible();
  await page.getByLabel('Process count').fill('0');
  await page.getByRole('button', { name: 'Generate workload' }).click();
  await expect(page.getByText('Total: 0 processes.')).toBeVisible();
  await page.getByRole('button', { name: 'Compare algorithms' }).click();
  await expect(page.getByRole('status')).toHaveText(
    'Comparison complete. All algorithms succeeded.',
  );
  await page.getByLabel('Experiment module').selectOption('memory');
  await page.getByLabel('Workload source').selectOption('generated');
  await revealLabDetails(page);
  await page.getByLabel('Memory pattern').selectOption('localityHeavy');
  await revealLabDetails(page);
  await page.getByLabel('Working-set size').fill('65');
  await page.getByRole('button', { name: 'Generate workload' }).click();
  await expect(page.getByLabel('Working-set size')).toHaveAttribute(
    'aria-invalid',
    'true',
  );
  await expect(
    page.getByText('Working-set size must not exceed page count.'),
  ).toBeVisible();
});

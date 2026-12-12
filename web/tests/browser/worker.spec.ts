import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';

function clientEntry(baseURL: string): string {
  const manifest: Record<string, { file: string }> = JSON.parse(
    readFileSync(
      new URL('../../dist/.vite/manifest.json', import.meta.url),
      'utf8',
    ),
  );
  return new URL(manifest['src/validation/client.ts'].file, baseURL).href;
}

test('validates concurrent CPU and memory inputs in the production worker and WASM', async ({
  page,
  baseURL,
}) => {
  const workers: string[] = [];
  const wasmResponses: number[] = [];
  page.on('worker', (worker) => workers.push(worker.url()));
  page.on('response', (response) => {
    if (new URL(response.url()).pathname.endsWith('.wasm'))
      wasmResponses.push(response.status());
  });
  await page.goto('./');
  const results = await page.evaluate(async (url) => {
    // This test-only harness imports the emitted client entry. The production
    // interface has no validation controls or testing hooks.
    const {
      ValidationWorkerClient,
    }: typeof import('../../src/validation/client') = await import(url);
    const client = new ValidationWorkerClient();
    try {
      const concurrent = await Promise.all([
        client.validateCpuInput({
          processes: [{ id: 'p', arrivalTime: 0, cpuBurst: 2 }],
          algorithm: { type: 'fcfs' },
          contextSwitchOverhead: 0,
        }),
        client.validateCpuInput({
          processes: [{ id: 'p', arrivalTime: 0, cpuBurst: 0 }],
          algorithm: { type: 'roundRobin', timeQuantum: 0 },
          contextSwitchOverhead: 0,
        }),
        client.validateMemoryInput({
          algorithm: { type: 'lru' },
          frameCount: 2,
          references: [3, 0, 3],
        }),
        client.validateMemoryInput({
          algorithm: { type: 'fifo' },
          frameCount: 0,
          references: [],
        }),
        client.validateCpuInput(null),
        client.validateMemoryInput({
          algorithm: { type: 'unsupported' },
          frameCount: 1,
          references: [],
        }),
      ]);
      const reused = await client.validateCpuInput({
        processes: [],
        algorithm: { type: 'mlfq', timeQuantums: [1] },
        contextSwitchOverhead: 0,
      });
      return { concurrent, reused };
    } finally {
      client.dispose();
    }
  }, clientEntry(baseURL!));

  expect(results.concurrent[0]).toEqual({
    status: 'valid',
    input: {
      processes: [{ id: 'p', arrivalTime: 0, cpuBurst: 2 }],
      algorithm: { type: 'fcfs' },
      contextSwitchOverhead: 0,
    },
  });
  expect(results.concurrent[1]).toEqual({
    status: 'invalid',
    errors: [
      { field: '/processes/0/cpuBurst', code: 'MustBePositive' },
      { field: '/algorithm/timeQuantum', code: 'MustBePositive' },
    ],
  });
  expect(results.concurrent[2]).toEqual({
    status: 'valid',
    input: { algorithm: { type: 'lru' }, frameCount: 2, references: [3, 0, 3] },
  });
  expect(results.concurrent[3]).toEqual({
    status: 'invalid',
    errors: [{ field: '/frameCount', code: 'MustBePositive' }],
  });
  for (const result of results.concurrent.slice(4)) {
    expect(result).toEqual({
      status: 'malformed',
      error: { message: expect.any(String) },
    });
  }
  expect(results.reused).toEqual({
    status: 'valid',
    input: {
      processes: [],
      algorithm: {
        type: 'mlfq',
        timeQuantums: [1],
        priorityBoostInterval: null,
      },
      contextSwitchOverhead: 0,
    },
  });
  expect(workers).toHaveLength(1);
  expect(workers[0]).toContain('/assets/validation.worker-');
  expect(wasmResponses).toEqual([200]);
});

test('reports initialization failures and reuses the failed initialization promise', async ({
  page,
  baseURL,
}) => {
  let attempts = 0;
  await page.route('**/*.wasm', (route) => {
    attempts++;
    return route.abort();
  });
  await page.goto('./');
  const failures = await page.evaluate(async (url) => {
    const {
      ValidationWorkerClient,
    }: typeof import('../../src/validation/client') = await import(url);
    const client = new ValidationWorkerClient();
    const message = (error: unknown) =>
      error instanceof Error ? error.message : String(error);
    try {
      const first = await Promise.all([
        client.validateCpuInput(null).catch(message),
        client.validateMemoryInput(null).catch(message),
      ]);
      return [...first, await client.validateCpuInput(null).catch(message)];
    } finally {
      client.dispose();
    }
  }, clientEntry(baseURL!));
  for (const failure of failures)
    expect(failure).toMatch(/initialization failed/);
  expect(attempts).toBe(1);
});

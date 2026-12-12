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
        client
          .executeCpu(
            {
              processes: [],
              algorithm: { type: 'fcfs' },
              contextSwitchOverhead: 0,
            },
            { outputMode: 'summary' },
          )
          .catch(message),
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

// Workloads and expected intervals from core/tests/{fcfs,sjf,srtf,
// round_robin,mlfq,context_switch}.rs; run the compiled scheduler, with no mocks.
const knownCases: {
  name: string;
  input: import('../../src/types/generated/inputs').CpuWorkload;
  intervals: (string | number)[][];
  completion: number[];
}[] = [
  {
    name: 'fcfs',
    input: {
      processes: [
        { id: 'Z', arrivalTime: 0, cpuBurst: 2 },
        { id: 'A', arrivalTime: 0, cpuBurst: 1 },
      ],
      algorithm: { type: 'fcfs' },
      contextSwitchOverhead: 0,
    },
    intervals: [
      ['Z', 0, 2],
      ['A', 2, 3],
    ],
    completion: [2, 3],
  },
  {
    name: 'sjf',
    input: {
      processes: [
        { id: 'P1', arrivalTime: 0, cpuBurst: 6 },
        { id: 'P2', arrivalTime: 1, cpuBurst: 4 },
        { id: 'P3', arrivalTime: 2, cpuBurst: 1 },
        { id: 'P4', arrivalTime: 2, cpuBurst: 1 },
      ],
      algorithm: { type: 'sjf' },
      contextSwitchOverhead: 0,
    },
    intervals: [
      ['P1', 0, 6],
      ['P3', 6, 7],
      ['P4', 7, 8],
      ['P2', 8, 12],
    ],
    completion: [6, 12, 7, 8],
  },
  {
    name: 'srtf',
    input: {
      processes: [
        { id: 'P1', arrivalTime: 0, cpuBurst: 8 },
        { id: 'P2', arrivalTime: 1, cpuBurst: 4 },
        { id: 'P3', arrivalTime: 2, cpuBurst: 2 },
      ],
      algorithm: { type: 'srtf' },
      contextSwitchOverhead: 0,
    },
    intervals: [
      ['P1', 0, 1],
      ['P2', 1, 2],
      ['P3', 2, 4],
      ['P2', 4, 7],
      ['P1', 7, 14],
    ],
    completion: [14, 7, 4],
  },
  {
    name: 'roundRobin',
    input: {
      processes: [
        { id: 'P1', arrivalTime: 0, cpuBurst: 5 },
        { id: 'P2', arrivalTime: 1, cpuBurst: 3 },
        { id: 'P3', arrivalTime: 2, cpuBurst: 1 },
      ],
      algorithm: { type: 'roundRobin', timeQuantum: 2 },
      contextSwitchOverhead: 0,
    },
    intervals: [
      ['P1', 0, 2],
      ['P2', 2, 4],
      ['P3', 4, 5],
      ['P1', 5, 7],
      ['P2', 7, 8],
      ['P1', 8, 9],
    ],
    completion: [9, 8, 5],
  },
  {
    name: 'mlfq',
    input: {
      processes: [
        { id: 'P1', arrivalTime: 0, cpuBurst: 7 },
        { id: 'P2', arrivalTime: 3, cpuBurst: 1 },
      ],
      algorithm: { type: 'mlfq', timeQuantums: [2, 4] },
      contextSwitchOverhead: 0,
    },
    intervals: [
      ['P1', 0, 2],
      ['P1', 2, 3],
      ['P2', 3, 4],
      ['P1', 4, 7],
      ['P1', 7, 8],
    ],
    completion: [8, 4],
  },
  {
    name: 'context switching',
    input: {
      processes: [
        { id: 'P1', arrivalTime: 0, cpuBurst: 3 },
        { id: 'P2', arrivalTime: 1, cpuBurst: 2 },
      ],
      algorithm: { type: 'fcfs' },
      contextSwitchOverhead: 1,
    },
    intervals: [
      ['P1', 0, 3],
      ['switch', 3, 4],
      ['P2', 4, 6],
    ],
    completion: [3, 6],
  },
];

for (const known of knownCases) {
  test(`executes native known case: ${known.name}, with equivalent summary metrics`, async ({
    page,
    baseURL,
  }) => {
    const assetPaths: string[] = [];
    page.on('response', (response) => {
      if (/\.(wasm|js)$/.test(new URL(response.url()).pathname)) {
        expect(response.status()).toBe(200);
        assetPaths.push(new URL(response.url()).pathname);
      }
    });
    await page.goto('./');
    const results = await page.evaluate(
      async ({ url, input }) => {
        const {
          ValidationWorkerClient,
        }: typeof import('../../src/validation/client') = await import(url);
        const client = new ValidationWorkerClient();
        try {
          return await Promise.all([
            client.executeCpu(input, { outputMode: 'trace' }),
            client.validateCpuInput(input),
            client.executeCpu(input, { outputMode: 'summary' }),
            client.validateMemoryInput({
              algorithm: { type: 'lru' },
              frameCount: 2,
              references: [1, 2, 1],
            }),
          ]);
        } finally {
          client.dispose();
        }
      },
      { url: clientEntry(baseURL!), input: known.input },
    );
    const [trace, validation, summary, memory] = results;
    expect(validation.status).toBe('valid');
    expect(memory.status).toBe('valid');
    expect(trace.status).toBe('completed');
    expect(summary.status).toBe('completed');
    if (trace.status !== 'completed' || summary.status !== 'completed')
      throw new Error('Expected completed simulation');
    expect(
      trace.result.trace?.intervals.map((interval) => [
        interval.type === 'execution' ? interval.processId : 'switch',
        interval.start,
        interval.end,
      ]),
    ).toEqual(known.intervals);
    expect(trace.result.metrics.map((metric) => metric.completionTime)).toEqual(
      known.completion,
    );
    expect(trace.result.trace?.inspection?.changes).toHaveLength(
      trace.result.trace?.events.length ?? 0,
    );
    expect(
      trace.result.trace?.inspection?.initial.processes.map(
        (process) => process.state,
      ),
    ).toEqual(known.input.processes.map(() => 'notArrived'));
    expect(summary.result).toEqual({ ...trace.result, trace: null });
    expect(trace.result.finalTime).toBe(known.intervals.at(-1)![2]);
    if (known.name === 'context switching') {
      expect(trace.result.aggregates).toMatchObject({
        busyTime: 5,
        contextSwitchTime: 1,
        contextSwitchCount: 1,
        cpuUtilization: 5 / 6,
      });
      expect(trace.result.metrics[1]).toEqual({
        processId: 'P2',
        completionTime: 6,
        turnaroundTime: 5,
        waitingTime: 3,
        responseTime: 3,
      });
    }
    const base = new URL(baseURL!).pathname;
    expect(assetPaths.some((path) => path.endsWith('.wasm'))).toBe(true);
    expect(
      assetPaths.some((path) => path.includes('/assets/validation.worker-')),
    ).toBe(true);
    expect(assetPaths.every((path) => path.startsWith(base))).toBe(true);
  });
}

test('returns structured execution errors and remains usable after budget exhaustion', async ({
  page,
  baseURL,
}) => {
  await page.goto('./');
  const outcomes = await page.evaluate(async (url) => {
    const {
      ValidationWorkerClient,
    }: typeof import('../../src/validation/client') = await import(url);
    const client = new ValidationWorkerClient();
    const input: import('../../src/types/generated/inputs').CpuWorkload = {
      processes: [{ id: 'p', arrivalTime: 0, cpuBurst: 1 }],
      algorithm: { type: 'fcfs' },
      contextSwitchOverhead: 0,
    };
    try {
      const failures = [];
      for (const outputMode of ['trace', 'summary'] as const) {
        failures.push(
          await client.executeCpu(
            { ...input, processes: [{ id: 'p', arrivalTime: 0, cpuBurst: 0 }] },
            { outputMode },
          ),
        );
        failures.push(
          await client.executeCpu(
            {
              ...input,
              processes: [
                { id: 'p', arrivalTime: Number.MAX_SAFE_INTEGER, cpuBurst: 1 },
              ],
            },
            { outputMode },
          ),
        );
        failures.push(
          await client.executeCpu(
            {
              ...input,
              processes: [
                { id: 'p', arrivalTime: 0, cpuBurst: 1 },
                { id: 'q', arrivalTime: 0, cpuBurst: 1 },
              ],
              contextSwitchOverhead: Number.MAX_SAFE_INTEGER,
            },
            { outputMode },
          ),
        );
        // An unknown policy is malformed at Rust's boundary, even if transport is bypassed.
        failures.push(
          await client.executeCpu(
            { ...input, algorithm: JSON.parse('{"type":"unknown"}') },
            { outputMode },
          ),
        );
        failures.push(
          await client.executeCpu(
            {
              ...input,
              processes: [
                { id: 'p', arrivalTime: 0, cpuBurst: Number.MAX_SAFE_INTEGER },
              ],
              algorithm: { type: 'roundRobin', timeQuantum: 1 },
            },
            { outputMode },
          ),
        );
        // Boosts while running, and during a long context switch, must consume
        // budget even when summary mode never constructs trace records.
        failures.push(
          await client.executeCpu(
            {
              ...input,
              processes: [{ id: 'p', arrivalTime: 0, cpuBurst: 1_000_000 }],
              algorithm: {
                type: 'mlfq',
                timeQuantums: [1_000_000],
                priorityBoostInterval: 1,
              },
            },
            { outputMode },
          ),
        );
        failures.push(
          await client.executeCpu(
            {
              ...input,
              processes: [
                { id: 'p', arrivalTime: 0, cpuBurst: 1 },
                { id: 'q', arrivalTime: 0, cpuBurst: 1 },
              ],
              contextSwitchOverhead: 1_000_000,
              algorithm: {
                type: 'mlfq',
                timeQuantums: [1],
                priorityBoostInterval: 1,
              },
            },
            { outputMode },
          ),
        );
      }
      const success = await client.executeCpu(input, { outputMode: 'summary' });
      return { failures, success };
    } finally {
      client.dispose();
    }
  }, clientEntry(baseURL!));
  for (let offset = 0; offset < outcomes.failures.length; offset += 7) {
    expect(outcomes.failures[offset]).toEqual({
      status: 'failed',
      error: {
        type: 'invalidInput',
        errors: [{ field: '/processes/0/cpuBurst', code: 'MustBePositive' }],
      },
    });
    expect(outcomes.failures[offset + 1]).toEqual({
      status: 'failed',
      error: {
        type: 'timestampOverflow',
        processId: 'p',
        start: Number.MAX_SAFE_INTEGER,
        cpuBurst: 1,
      },
    });
    expect(outcomes.failures[offset + 2]).toEqual({
      status: 'failed',
      error: {
        type: 'contextSwitchOverflow',
        start: 1,
        contextSwitchOverhead: Number.MAX_SAFE_INTEGER,
      },
    });
    expect(outcomes.failures[offset + 3]).toEqual({
      status: 'malformed',
      error: { message: expect.any(String) },
    });
    for (const result of outcomes.failures.slice(offset + 4, offset + 7))
      expect(result).toEqual({
        status: 'failed',
        error: { type: 'executionLimitExceeded' },
      });
  }
  expect(outcomes.success).toMatchObject({
    status: 'completed',
    result: { finalTime: 1, trace: null },
  });
});

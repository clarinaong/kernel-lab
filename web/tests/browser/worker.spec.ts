import { readFileSync, readdirSync } from 'node:fs';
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

// The same native known cases are checked in engine/core/tests/memory_limits.rs.
for (const known of [
  { policy: 'fifo', hits: 2, faults: 5, evictions: 2, pages: [4, 5, 3] },
  { policy: 'lru', hits: 1, faults: 6, evictions: 3, pages: [5, 4, 2] },
  { policy: 'optimal', hits: 2, faults: 5, evictions: 2, pages: [5, 2, 3] },
  { policy: 'clock', hits: 2, faults: 5, evictions: 2, pages: [4, 2, 5] },
] as const) {
  test(`executes native memory known case: ${known.policy}`, async ({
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
      async ({ url, policy }) => {
        const {
          ValidationWorkerClient,
        }: typeof import('../../src/validation/client') = await import(url);
        const client = new ValidationWorkerClient();
        const input = {
          algorithm: { type: policy },
          frameCount: 3,
          references: [1, 2, 3, 1, 4, 2, 5],
        };
        try {
          return await Promise.all([
            client.executeMemory(input, { outputMode: 'trace' }),
            client.executeCpu(
              {
                algorithm: { type: 'fcfs' },
                processes: [{ id: 'p', arrivalTime: 0, cpuBurst: 2 }],
                contextSwitchOverhead: 0,
              },
              { outputMode: 'summary' },
            ),
            client.validateMemoryInput(input),
            client.executeMemory(input, { outputMode: 'summary' }),
            client.validateCpuInput(null),
          ]);
        } finally {
          client.dispose();
        }
      },
      { url: clientEntry(baseURL!), policy: known.policy },
    );
    const [trace, cpu, validation, summary, malformed] = results;
    expect(cpu.status).toBe('completed');
    expect(validation.status).toBe('valid');
    expect(malformed.status).toBe('malformed');
    if (trace.status !== 'completed' || summary.status !== 'completed')
      throw new Error('Expected completed memory results');
    expect(trace.result.events).toHaveLength(7);
    expect(summary.result.events).toBeNull();
    expect(trace.result.metrics).toEqual({
      processedReferences: 7,
      hits: known.hits,
      faults: known.faults,
      evictions: known.evictions,
      hitRate: known.hits / 7,
      faultRate: known.faults / 7,
    });
    expect(summary.result).toEqual({ ...trace.result, events: null });
    expect(trace.result.finalFrames).toEqual(
      known.pages.map((page, frameIndex) => ({ frameIndex, page })),
    );
    if (known.policy === 'clock') {
      expect(trace.result.clock).toEqual({
        hand: 0,
        referenceBits: [true, false, true],
      });
      expect(trace.result.events?.[4].clock).toEqual({
        handBefore: 0,
        handAfter: 1,
        clearedFrames: [0, 1, 2],
        referenceBit: true,
      });
      expect(trace.result.events?.[6].clock).toEqual({
        handBefore: 1,
        handAfter: 0,
        clearedFrames: [1],
        referenceBit: true,
      });
      const bits: boolean[] = [];
      for (const event of trace.result.events ?? []) {
        for (const frame of event.clock?.clearedFrames ?? [])
          bits[frame] = false;
        bits[event.frameIndex] = event.clock?.referenceBit ?? false;
      }
      expect(bits).toEqual(trace.result.clock?.referenceBits);
    } else {
      expect(trace.result).not.toHaveProperty('clock');
      expect(trace.result.events?.[0]).not.toHaveProperty('clock');
    }
    if (known.policy === 'optimal') {
      // Pages 1 and 3 have no future use; lowest frame index wins the tie.
      expect(trace.result.events?.[4]).toMatchObject({
        frameIndex: 0,
        evictedPage: 1,
      });
      expect(trace.result.events?.[6]).toMatchObject({
        frameIndex: 0,
        evictedPage: 4,
      });
    }
    expect(assetPaths.some((path) => path.endsWith('.wasm'))).toBe(true);
    expect(assetPaths.some((path) => path.includes('validation.worker-'))).toBe(
      true,
    );
    for (const path of assetPaths)
      expect(path.startsWith(new URL(baseURL!).pathname)).toBe(true);
  });
}

test('memory errors, policy work limits, safe sparse values and empty traces remain usable', async ({
  page,
  baseURL,
}) => {
  await page.goto('./');
  const results = await page.evaluate(async (url) => {
    const {
      ValidationWorkerClient,
    }: typeof import('../../src/validation/client') = await import(url);
    const client = new ValidationWorkerClient();
    try {
      const invalid = await client.executeMemory(
        { algorithm: { type: 'fifo' }, frameCount: 0, references: [] },
        { outputMode: 'trace' },
      );
      const limits = [];
      for (const outputMode of ['trace', 'summary'] as const) {
        limits.push(
          await client.executeMemory(
            {
              algorithm: { type: 'fifo' },
              frameCount: 1,
              references: Array(100001).fill(0),
            },
            { outputMode },
          ),
        );
        limits.push(
          await client.executeMemory(
            {
              algorithm: { type: 'optimal' },
              frameCount: 1,
              references: Array(50001).fill(0),
            },
            { outputMode },
          ),
        );
        limits.push(
          await client.executeMemory(
            {
              algorithm: { type: 'clock' },
              frameCount: 50000,
              references: Array.from({ length: 50001 }, (_, i) => i),
            },
            { outputMode },
          ),
        );
      }
      const sparse = [];
      for (const type of ['fifo', 'lru', 'optimal', 'clock'] as const) {
        sparse.push(
          await client.executeMemory(
            {
              algorithm: { type },
              frameCount: Number.MAX_SAFE_INTEGER,
              references: [0, Number.MAX_SAFE_INTEGER, 0],
            },
            { outputMode: 'trace' },
          ),
        );
        sparse.push(
          await client.executeMemory(
            {
              algorithm: { type },
              frameCount: Number.MAX_SAFE_INTEGER,
              references: [],
            },
            { outputMode: 'trace' },
          ),
        );
      }
      return { invalid, limits, sparse };
    } finally {
      client.dispose();
    }
  }, clientEntry(baseURL!));
  expect(results.invalid).toEqual({
    status: 'failed',
    error: {
      type: 'invalidInput',
      errors: [{ field: '/frameCount', code: 'MustBePositive' }],
    },
  });
  for (const result of results.limits)
    expect(result).toEqual({
      status: 'failed',
      error: { type: 'executionLimitExceeded' },
    });
  for (const [index, result] of results.sparse.entries()) {
    if (result.status !== 'completed')
      throw new Error('Expected memory worker to recover');
    expect(result.result.finalFrames).toEqual(
      index % 2
        ? []
        : [
            { frameIndex: 0, page: 0 },
            { frameIndex: 1, page: Number.MAX_SAFE_INTEGER },
          ],
    );
    expect(result.result.events).toHaveLength(index % 2 ? 0 : 3);
    expect(result.result.metrics).toMatchObject(
      index % 2
        ? { processedReferences: 0, hits: 0, faults: 0, evictions: 0 }
        : { processedReferences: 3, hits: 1, faults: 2, evictions: 0 },
    );
    if (index % 2 === 0) {
      expect(typeof result.result.events?.[1].page).toBe('number');
      expect(result.result.events?.[1].evictedPage).toBeNull();
    }
  }
});

test('malformed memory execution is structured data in the actual worker', async ({
  page,
  baseURL,
}) => {
  const asset = readdirSync(
    new URL('../../dist/assets/', import.meta.url),
  ).find(
    (name) => name.startsWith('validation.worker-') && name.endsWith('.js'),
  );
  if (!asset) throw new Error('Expected production worker asset');
  await page.goto('./');
  const responses = await page.evaluate(
    async (url) => {
      const worker = new Worker(url, { type: 'module' });
      try {
        const received = new Map<
          string,
          import('../../src/validation/protocol').ValidationResponse
        >();
        return await new Promise<
          import('../../src/validation/protocol').ValidationResponse[]
        >((resolve, reject) => {
          worker.addEventListener('error', (event) =>
            reject(new Error(event.message)),
          );
          worker.addEventListener(
            'message',
            (
              event: MessageEvent<
                import('../../src/validation/protocol').ValidationResponse
              >,
            ) => {
              received.set(event.data.id, event.data);
              if (received.size === 4)
                resolve(
                  ['input', 'shape', 'options', 'valid'].map((id) =>
                    received.get(id)!,
                  ),
                );
            },
          );
          const input = {
            algorithm: { type: 'fifo' },
            frameCount: 1,
            references: [0],
          };
          worker.postMessage({
            id: 'input',
            kind: 'executeMemory',
            input: null,
            options: { outputMode: 'trace' },
          });
          worker.postMessage({
            id: 'shape',
            kind: 'executeMemory',
            input: { ...input, references: ['bad'] },
            options: { outputMode: 'trace' },
          });
          worker.postMessage({
            id: 'options',
            kind: 'executeMemory',
            input,
            options: { outputMode: 'unknown' },
          });
          worker.postMessage({
            id: 'valid',
            kind: 'executeMemory',
            input,
            options: { outputMode: 'trace' },
          });
        });
      } finally {
        worker.terminate();
      }
    },
    new URL(`assets/${asset}`, baseURL!).href,
  );
  for (const response of responses.slice(0, 3))
    expect(response).toMatchObject({
      status: 'success',
      kind: 'executeMemory',
      result: { status: 'malformed', error: { message: expect.any(String) } },
    });
  expect(responses[3]).toMatchObject({
    id: 'valid',
    status: 'success',
    kind: 'executeMemory',
    result: {
      status: 'completed',
      result: { finalFrames: [{ frameIndex: 0, page: 0 }] },
    },
  });
});

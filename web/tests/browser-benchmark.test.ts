import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import {
  matrix,
  options,
  statistics,
  recordedLimits,
} from '../benchmarks/config.ts';

test('browser timing defaults and explicit overrides are unambiguous', () => {
  expect(options([])).toEqual({
    profile: 'default',
    warmups: 3,
    repetitions: 10,
    timeoutMs: 30000,
    baselineMs: 1000,
    traceCpuSize: 20,
  });
  expect(
    options([
      '--stress',
      '--warmups=0',
      '--repetitions=1',
      '--timeout-ms=5000',
      '--case=cpu/',
    ]),
  ).toMatchObject({
    profile: 'stress',
    warmups: 0,
    repetitions: 1,
    timeoutMs: 5000,
    filter: 'cpu/',
  });
  expect(options(['--smoke'])).toMatchObject({
    profile: 'smoke',
    warmups: 0,
    repetitions: 1,
  });
  expect(options(['--smoke', '--repetitions=4', '--warmups=2'])).toMatchObject({
    warmups: 2,
    repetitions: 4,
  });
});
test.each([
  ['--smoke', '--stress'],
  ['--repetitions=0'],
  ['--warmups=-1'],
  ['--warmups=1.5'],
  ['--timeout-ms=9007199254740992'],
  ['--repetitions=101'],
  ['--unknown'],
])('rejects invalid benchmark options %j', (...args) => {
  expect(() => options(args)).toThrow();
});
test('normal matrix uses materialized default sizes and paired smaller traces without stress', () => {
  const plan = matrix('default');
  expect(plan.cases).toHaveLength(30);
  expect(new Set(plan.cases.map((c) => c.id)).size).toBe(30);
  expect(
    plan.workloads
      .filter((w) => !w.id.endsWith('/paired'))
      .map((w) => [w.module, w.pattern, w.size]),
  ).toEqual([
    ['cpu', 'mixedBurstLengths', 1000],
    ['cpu', 'burstyArrivals', 1000],
    ['memory', 'uniform', 10000],
    ['memory', 'localityHeavy', 10000],
  ]);
  for (const trace of plan.cases.filter((c) => c.mode === 'trace')) {
    const summary = plan.cases.find(
      (c) =>
        c.workloadId === trace.workloadId &&
        c.algorithm.type === trace.algorithm.type &&
        c.mode === 'summary',
    );
    expect(summary).toEqual({
      ...trace,
      id: trace.id.replace('/trace', '/summary'),
      mode: 'summary',
    });
    expect(plan.workloads.find((w) => w.id === trace.workloadId)?.size).toBe(
      trace.module === 'cpu' ? 20 : 1000,
    );
  }
  expect(
    plan.cases.find((c) => c.algorithm.type === 'mlfq')?.algorithm,
  ).toEqual({
    type: 'mlfq',
    timeQuantums: [2, 4, 8],
    priorityBoostInterval: 100,
  });
});
test('stress counts are opt-in and not silently reduced; smoke stays small', () => {
  const plan = matrix('stress');
  expect(plan.cases).toHaveLength(18);
  expect(plan.workloads.map((w) => w.size)).toEqual([
    10000, 10000, 100000, 100000,
  ]);
  expect(plan.cases.every((c) => c.mode === 'summary')).toBe(true);
  expect(
    matrix('default', 100).workloads.find(
      (w) => w.module === 'cpu' && w.id.endsWith('/paired'),
    )?.size,
  ).toBe(100);
  expect(options(['--trace-cpu-size=100']).traceCpuSize).toBe(100);
  expect(matrix('smoke').workloads.every((w) => w.size <= 32)).toBe(true);
});
test('statistics retain samples, use nearest-rank P95, and distinguish no observations from zero delay', () => {
  const data = [10, 1, 9, 2, 8, 3, 7, 4, 6, 5];
  expect(statistics(data)).toEqual({
    count: 10,
    median: 5.5,
    p95: 10,
    min: 1,
    max: 10,
  });
  expect(data[0]).toBe(10);
  expect(statistics([0])).toEqual({
    count: 1,
    median: 0,
    p95: 0,
    min: 0,
    max: 0,
  });
  expect(statistics([])).toEqual({
    count: 0,
    median: null,
    p95: null,
    min: null,
    max: null,
  });
  expect(statistics([3, 1, 2]).median).toBe(2);
  for (const invalid of [NaN, Infinity, -1])
    expect(() => statistics([invalid])).toThrow();
});

test('records live source limits and fails rather than inventing missing metadata', () => {
  const wasm = readFileSync('../engine/wasm/src/lib.rs', 'utf8');
  const worker = readFileSync('src/validation/validation.worker.ts', 'utf8');
  const client = readFileSync('src/validation/client.ts', 'utf8');
  const limits = recordedLimits(wasm, worker, client);
  expect(limits).toMatchObject({
    cpuProcesses: 10000,
    memoryReferences: 100000,
    chunkWork: 256,
  });
  expect(
    recordedLimits(
      wasm,
      worker.replace('CHUNK_WORK = 256', 'CHUNK_WORK = 128'),
      client,
    ).chunkWork,
  ).toBe(128);
  expect(() => recordedLimits('', worker, client)).toThrow('Cannot read');
  expect(statistics(Array.from({ length: 20 }, (_, i) => i + 1)).p95).toBe(19);
});

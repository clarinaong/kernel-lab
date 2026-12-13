import {
  fireEvent,
  render,
  screen,
  within,
  waitFor,
} from '@testing-library/react';
import { beforeEach, expect, test, vi } from 'vitest';
import {
  parseSweep,
  MAX_SWEEP_JOBS,
  MAX_SWEEP_VALUES,
} from '../src/experiments/sweep';
import { createExperimentStore } from '../src/experiments/store';
import { ExperimentScreen } from '../src/experiments/screen';
import { SweepResults } from '../src/experiments/sweep-results';
import { sweepPoints, sweepMetric } from '../src/experiments/sweep-data';
import { sample } from './fixtures/cpu-run';
import type { Comparison } from '../src/experiments/store';
import type { CpuRunResult } from '../src/types/generated/inputs';

function worker() {
  return {
    executeCpu: vi.fn().mockResolvedValue({
      status: 'completed',
      result: { ...sample().result, trace: null },
    }),
    executeMemory: vi.fn().mockResolvedValue({
      status: 'completed',
      result: {
        events: null,
        finalFrames: [],
        metrics: {
          processedReferences: 12,
          hits: 3,
          faults: 9,
          evictions: 6,
          hitRate: 0.25,
          faultRate: 0.75,
        },
      },
    }),
    cancelExecutions: vi.fn().mockResolvedValue(undefined),
    dispose: vi.fn(),
    generateCpuPreset: vi.fn().mockResolvedValue({
      status: 'completed',
      result: {
        config: { preset: 'mixedBurstLengths', seed: 42, processCount: 1 },
        generatorVersion: 'cpu-chacha8-v1',
        presetVersion: 'cpu-presets-v1',
        processes: [{ id: 'G', arrivalTime: 0, cpuBurst: 4 }],
      },
    }),
    generateMemory: vi.fn().mockResolvedValue({
      status: 'completed',
      result: {
        config: { seed: 42, referenceCount: 3, pageCount: 2 },
        generatorVersion: 'memory-uniform-chacha8-v1',
        references: [0, 1, 0],
      },
    }),
    generateCpu: vi.fn(),
    generateMemoryPattern: vi.fn(),
    generateMemoryLocality: vi.fn(),
  };
}
const clients = vi.hoisted(() => [] as ReturnType<typeof worker>[]);
vi.mock('../src/validation/client', () => ({
  ValidationWorkerClient: class {
    constructor() {
      const client = worker();
      clients.push(client);
      return client;
    }
  },
}));
beforeEach(() => {
  clients.length = 0;
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
});
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

test.each([
  ['0', '10', '3', [0, 3, 6, 9]],
  ['1', '5', '2', [1, 3, 5]],
  [
    '9007199254740987',
    '9007199254740991',
    '2',
    [9007199254740987, 9007199254740989, 9007199254740991],
  ],
  ['0', '9007199254740991', '9007199254740991', [0, 9007199254740991]],
] as const)(
  'range %s..%s step %s uses exact checked values',
  (start, end, step, values) => {
    expect(
      parseSweep({ parameter: 'overhead', start, end, step }, 2).plan,
    ).toMatchObject({ values, jobCount: values.length * 2 });
  },
);
test.each(['', '-1', '1.5', '1e2', '0x10', ' 1', '9007199254740992'])(
  'strict raw range parsing rejects %j',
  (text) => {
    for (const field of ['start', 'end', 'step'] as const)
      expect(
        parseSweep(
          {
            parameter: 'overhead',
            start: '0',
            end: '4',
            step: '1',
            [field]: text,
          },
          1,
        ).fields[field],
      ).toBeTruthy();
  },
);
test('range validation distinguishes zero overhead, positivity, reversed ranges, minimum values and bounds before expansion', () => {
  expect(
    parseSweep({ parameter: 'overhead', start: '0', end: '1', step: '1' }, 1)
      .plan?.values,
  ).toEqual([0, 1]);
  for (const parameter of ['quantum', 'frames'] as const)
    expect(
      parseSweep({ parameter, start: '0', end: '2', step: '1' }, 1).fields
        .start,
    ).toBeTruthy();
  expect(
    parseSweep({ parameter: 'frames', start: '1', end: '2', step: '0' }, 1)
      .fields.step,
  ).toBeTruthy();
  expect(
    parseSweep({ parameter: 'frames', start: '3', end: '2', step: '1' }, 1)
      .fields.end,
  ).toBeTruthy();
  for (const [start, end, step] of [
    ['2', '2', '1'],
    ['1', '2', '5'],
  ])
    expect(
      parseSweep({ parameter: 'frames', start, end, step }, 1).error,
    ).toMatch(/at least two/);
  expect(
    parseSweep(
      { parameter: 'frames', start: '1', end: '9007199254740991', step: '1' },
      1,
    ).error,
  ).toMatch(/limit exceeded/);
  expect(
    parseSweep({ parameter: 'frames', start: '1', end: '26', step: '1' }, 4)
      .error,
  ).toMatch(/100 total jobs/);
  expect(
    parseSweep(
      {
        parameter: 'frames',
        start: '1',
        end: String(MAX_SWEEP_VALUES),
        step: '1',
      },
      3,
    ).plan?.jobCount,
  ).toBe(96);
  expect(MAX_SWEEP_JOBS).toBe(100);
  expect(
    parseSweep({ parameter: 'frames', start: '1', end: '2', step: '1' }, 0)
      .error,
  ).toMatch(/Select at least one/);
});

test('overhead jobs are point-major and reuse one immutable process list with every policy’s fixed settings', async () => {
  const store = createExperimentStore();
  const client = worker();
  store.getState().setExperimentMode('sweep');
  store
    .getState()
    .editSweep({ parameter: 'overhead', start: '0', end: '5', step: '2' });
  store.getState().select('cpu', ['mlfq', 'sjf', 'roundRobin', 'srtf', 'fcfs']);
  store.getState().editCpu({
    ...store.getState().cpu.draft,
    overhead: '-',
    quantum: '3',
    quantums: '1, 3',
    boost: '7',
  });
  await store.getState().run(client);
  const calls = client.executeCpu.mock.calls;
  expect(
    calls.map(([input]) => [input.contextSwitchOverhead, input.algorithm.type]),
  ).toEqual(
    [0, 2, 4].flatMap((value) =>
      ['fcfs', 'sjf', 'srtf', 'roundRobin', 'mlfq'].map((policy) => [
        value,
        policy,
      ]),
    ),
  );
  for (const [input, options, control] of calls) {
    expect(input.processes).toBe(calls[0][0].processes);
    expect(Object.isFrozen(input.processes[0])).toBe(true);
    expect(input.processes.map((p: { id: string }) => p.id)).toEqual([
      'P1',
      'P2',
      'P3',
    ]);
    expect(options).toEqual({ outputMode: 'summary' });
    expect(control.jobId).toBe(
      `${input.contextSwitchOverhead}:${input.algorithm.type}`,
    );
    if (input.algorithm.type === 'roundRobin')
      expect(input.algorithm.timeQuantum).toBe(3);
    if (input.algorithm.type === 'mlfq')
      expect(input.algorithm).toEqual({
        type: 'mlfq',
        timeQuantums: [1, 3],
        priorityBoostInterval: 7,
      });
  }
  expect(new Set(calls.map(([, , control]) => control.jobId)).size).toBe(15);
  expect(store.getState().cpu.comparison?.snapshot.sweep?.values).toEqual([
    0, 2, 4,
  ]);
});

test('quantum sweeps use only Round Robin, fixed overhead and exact workloads while preserving manual policy selections', async () => {
  const store = createExperimentStore();
  const client = worker();
  store.getState().setExperimentMode('sweep');
  store
    .getState()
    .editSweep({ parameter: 'quantum', start: '1', end: '4', step: '2' });
  store.getState().editCpu({
    ...store.getState().cpu.draft,
    quantum: '-',
    quantums: '-',
    overhead: '2',
  });
  await store.getState().run(client);
  expect(
    client.executeCpu.mock.calls.map(([input]) => input.algorithm),
  ).toEqual([
    { type: 'roundRobin', timeQuantum: 1 },
    { type: 'roundRobin', timeQuantum: 3 },
  ]);
  for (const [input] of client.executeCpu.mock.calls) {
    expect(input.contextSwitchOverhead).toBe(2);
    expect(input.processes).toBe(client.executeCpu.mock.calls[0][0].processes);
  }
  expect(store.getState().cpu.selected).toEqual(['fcfs', 'sjf']);
  store.getState().setExperimentMode('single');
  await store.getState().run(client);
  expect(
    client.executeCpu.mock.calls
      .slice(-2)
      .map(([input]) => input.algorithm.type),
  ).toEqual(['fcfs', 'sjf']);
});

test('frame sweeps accept one policy and preserve references across points', async () => {
  const store = createExperimentStore();
  const client = worker();
  store.getState().switchModule('memory');
  store.getState().setExperimentMode('sweep');
  store.getState().select('memory', ['clock', 'fifo']);
  store
    .getState()
    .editSweep({ parameter: 'frames', start: '3', end: '4', step: '1' });
  store.getState().editMemory({
    ...store.getState().memory.draft,
    frames: '-',
    references: '1 2 3 4 1 2 5 1 2 3 4 5',
  });
  await store.getState().run(client);
  expect(
    client.executeMemory.mock.calls.map(([input]) => [
      input.frameCount,
      input.algorithm.type,
    ]),
  ).toEqual([
    [3, 'fifo'],
    [3, 'clock'],
    [4, 'fifo'],
    [4, 'clock'],
  ]);
  for (const [input, options] of client.executeMemory.mock.calls) {
    expect(input.references).toBe(
      client.executeMemory.mock.calls[0][0].references,
    );
    expect(Object.isFrozen(input.references)).toBe(true);
    expect(options).toEqual({ outputMode: 'summary' });
  }
  store.getState().select('memory', ['fifo']);
  await store.getState().run(client);
  expect(store.getState().memory.comparison?.rows).toHaveLength(2);
});

test.each(['cpu', 'memory'] as const)(
  '%s generated inputs and provenance are reused across every point and later sweeps',
  async (module) => {
    const store = createExperimentStore();
    const client = worker();
    store.getState().switchModule(module);
    store.getState().setInputMode('generated');
    await store.getState().generate(client);
    const original = store.getState()[module].materialized!;
    store.getState().setExperimentMode('sweep');
    store
      .getState()
      .editSweep(
        module === 'cpu'
          ? { parameter: 'overhead', start: '0', end: '2', step: '1' }
          : { parameter: 'frames', start: '2', end: '4', step: '1' },
      );
    await store.getState().run(client);
    await store.getState().run(client);
    expect(store.getState()[module].comparison?.snapshot.provenance).toBe(
      original,
    );
    if (original.module === 'cpu')
      for (const [input] of client.executeCpu.mock.calls)
        expect(input.processes).toBe(original.workload.processes);
    else
      for (const [input] of client.executeMemory.mock.calls)
        expect(input.references).toBe(original.workload.references);
    expect(
      module === 'cpu' ? client.generateCpuPreset : client.generateMemory,
    ).toHaveBeenCalledTimes(1);
  },
);

test('range/job errors prevent any worker submission', async () => {
  const store = createExperimentStore();
  const client = worker();
  store.getState().setExperimentMode('sweep');
  store.getState().editSweep({
    parameter: 'overhead',
    start: '0',
    end: '9999999',
    step: '1',
  });
  await store.getState().run(client);
  expect(store.getState().cpu.error).toMatch(/limit exceeded/);
  expect(client.executeCpu).not.toHaveBeenCalled();
});

test('expected failures remain gaps and independent jobs continue; worker failures retain not-run rows', async () => {
  const store = createExperimentStore();
  const client = worker();
  store.getState().setExperimentMode('sweep');
  store.getState().select('cpu', ['fcfs']);
  store
    .getState()
    .editSweep({ parameter: 'overhead', start: '0', end: '2', step: '1' });
  client.executeCpu.mockResolvedValueOnce({
    status: 'failed',
    error: { type: 'executionLimitExceeded' },
  });
  await store.getState().run(client);
  const comparison = store.getState().cpu.comparison!;
  expect(comparison.rows.map((row) => row.status)).toEqual([
    'failed',
    'completed',
    'completed',
  ]);
  expect(comparison.status).toBe('partial failure');
  expect(
    sweepPoints(comparison).map((point) =>
      sweepMetric(point.rows[0], true, 'waiting'),
    )[0],
  ).toBeNull();
  render(<SweepResults comparison={comparison} />);
  expect(screen.getByText(/Incomplete sweep:/)).toBeVisible();
  expect(
    within(
      screen.getByRole('table', { name: 'CPU parameter sweep results' }),
    ).getAllByRole('row'),
  ).toHaveLength(4);
  expect(screen.getByText('View data', { exact: false })).toBeVisible();
  client.executeCpu.mockClear().mockRejectedValueOnce(new Error('transport'));
  await store.getState().run(client);
  expect(client.executeCpu).toHaveBeenCalledTimes(1);
  expect(
    store.getState().cpu.comparison?.rows.map((row) => row.status),
  ).toEqual(['failed', 'not run', 'not run']);
});

test.each(['cancel', 'range', 'type', 'module', 'source', 'unmount'] as const)(
  '%s stops remaining sweep jobs and ignores stale progress/results',
  async (change) => {
    const store = createExperimentStore();
    const client = worker();
    store.getState().setExperimentMode('sweep');
    store
      .getState()
      .editSweep({ parameter: 'overhead', start: '0', end: '2', step: '1' });
    const pending = deferred<CpuRunResult>();
    const ack = deferred<void>();
    client.executeCpu.mockReturnValueOnce(pending.promise);
    client.cancelExecutions.mockReturnValueOnce(ack.promise);
    const run = store.getState().run(client);
    const control = client.executeCpu.mock.calls[0][2];
    control.onProgress({
      phase: 'execution',
      completed: 1,
      total: 3,
      preprocessed: 3,
      workUnits: 20,
    });
    expect(store.getState().cpu.comparison?.progress?.completed).toBe(1);
    if (change === 'cancel') void store.getState().cancel();
    if (change === 'range')
      store
        .getState()
        .editSweep({ parameter: 'overhead', start: '1', end: '3', step: '1' });
    if (change === 'type') store.getState().setExperimentMode('single');
    if (change === 'module') store.getState().switchModule('memory');
    if (change === 'source') store.getState().setInputMode('generated');
    if (change === 'unmount') store.getState().abandon();
    expect(client.cancelExecutions).toHaveBeenCalledTimes(1);
    control.onProgress({
      phase: 'execution',
      completed: 3,
      total: 3,
      preprocessed: 3,
      workUnits: 50,
    });
    pending.resolve({
      status: 'completed',
      result: { ...sample().result, trace: null },
    });
    await run;
    ack.resolve();
    await Promise.resolve();
    expect(client.executeCpu).toHaveBeenCalledTimes(1);
    if (change === 'cancel') {
      expect(store.getState().cpu.comparison?.status).toBe('cancelled');
      expect(store.getState().cpu.comparison?.rows[0].status).toBe('cancelled');
      expect(
        store
          .getState()
          .cpu.comparison?.rows.slice(1)
          .every((row) => row.status === 'not run'),
      ).toBe(true);
    } else expect(store.getState().cpu.comparison).toBeUndefined();
  },
);

test('sweep controls, metric selection, fixed settings and single-comparison drafts remain independent', async () => {
  render(<ExperimentScreen />);
  fireEvent.change(screen.getByLabelText('Experiment type'), {
    target: { value: 'sweep' },
  });
  expect(screen.getByText('Values (5): 0, 1, 2, 3, 4')).toBeVisible();
  expect(
    screen.getByText('Total jobs: 10 (5 values × 2 algorithms).'),
  ).toBeVisible();
  expect(
    screen.queryByLabelText('Context-switch overhead'),
  ).not.toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('Sweep parameter'), {
    target: { value: 'quantum' },
  });
  expect(screen.getByText(/Quantum sweeps run Round Robin only/)).toBeVisible();
  expect(screen.queryByLabelText('FCFS')).not.toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('Sweep start'), {
    target: { value: '1' },
  });
  fireEvent.change(screen.getByLabelText('Sweep end'), {
    target: { value: '2' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Run sweep' }));
  await waitFor(() =>
    expect(screen.getByRole('status')).toHaveTextContent('Sweep complete'),
  );
  expect(clients[0].executeCpu).toHaveBeenCalledTimes(2);
  fireEvent.change(screen.getByLabelText('Sweep chart metric'), {
    target: { value: 'response' },
  });
  expect(
    screen.getByRole('heading', {
      name: 'Mean response time by round robin quantum',
    }),
  ).toBeVisible();
  fireEvent.change(screen.getByLabelText('Sweep chart metric'), {
    target: { value: 'utilization' },
  });
  expect(
    screen.getByRole('heading', {
      name: 'CPU utilization by round robin quantum',
    }),
  ).toBeVisible();
  fireEvent.change(screen.getByLabelText('Experiment type'), {
    target: { value: 'single' },
  });
  expect(screen.getByLabelText('FCFS')).toBeChecked();
  expect(screen.getByLabelText('SJF')).toBeChecked();
  expect(screen.getByLabelText('Context-switch overhead')).toHaveValue('0');
});

test('five CPU series preserve every policy and unavailable metrics stay gaps', async () => {
  const store = createExperimentStore();
  const client = worker();
  store.getState().setExperimentMode('sweep');
  store.getState().select('cpu', ['fcfs', 'sjf', 'srtf', 'roundRobin', 'mlfq']);
  store
    .getState()
    .editSweep({ parameter: 'overhead', start: '0', end: '1', step: '1' });
  await store.getState().run(client);
  const comparison = store.getState().cpu.comparison!;
  const missing: Comparison = {
    ...comparison,
    rows: comparison.rows.map((row, index) =>
      index === 5 ? { ...row, status: 'not run', cpu: undefined } : row,
    ),
  };
  expect(sweepMetric(missing.rows[5], true, 'waiting')).toBeNull();
  expect(sweepPoints(missing).map((point) => point.value)).toEqual([0, 1]);
  render(<SweepResults comparison={missing} />);
  expect(
    within(screen.getByRole('list', { name: 'Series' })).getAllByRole(
      'listitem',
    ),
  ).toHaveLength(5);
});

test('late progress from the same policy at a previous point cannot overwrite the active point; cancellation keeps completed points', async () => {
  const store = createExperimentStore();
  const client = worker();
  store.getState().setExperimentMode('sweep');
  store.getState().select('cpu', ['fcfs']);
  store
    .getState()
    .editSweep({ parameter: 'overhead', start: '0', end: '2', step: '1' });
  const pending = deferred<CpuRunResult>();
  client.executeCpu
    .mockResolvedValueOnce({
      status: 'completed',
      result: { ...sample().result, trace: null },
    })
    .mockReturnValueOnce(pending.promise);
  const run = store.getState().run(client);
  await waitFor(() => expect(client.executeCpu).toHaveBeenCalledTimes(2));
  const old = client.executeCpu.mock.calls[0][2],
    active = client.executeCpu.mock.calls[1][2];
  expect(old.jobId).toBe('0:fcfs');
  expect(active.jobId).toBe('1:fcfs');
  old.onProgress({
    phase: 'finalizing',
    completed: 3,
    total: 3,
    preprocessed: 3,
    workUnits: 50,
  });
  expect(store.getState().cpu.comparison?.progress).toBeUndefined();
  active.onProgress({
    phase: 'execution',
    completed: 1,
    total: 3,
    preprocessed: 3,
    workUnits: 10,
  });
  expect(store.getState().cpu.comparison?.progress?.completed).toBe(1);
  await store.getState().cancel();
  pending.resolve({
    status: 'completed',
    result: { ...sample().result, trace: null },
  });
  await run;
  expect(
    store.getState().cpu.comparison?.rows.map((row) => row.status),
  ).toEqual(['completed', 'cancelled', 'not run']);
  expect(store.getState().cpu.comparison?.rows[0].cpu).toBeTruthy();
  expect(
    sweepPoints(store.getState().cpu.comparison!).map((point) =>
      sweepMetric(point.rows[0], true, 'waiting'),
    ),
  ).toEqual([sample().result.aggregates.waiting.mean, null, null]);
});

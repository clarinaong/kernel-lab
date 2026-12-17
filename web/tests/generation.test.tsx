import { reveal } from './reveal-details';
import { StrictMode } from 'react';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, expect, test, vi } from 'vitest';
import { ExperimentScreen } from '../src/experiments/screen';
import { createExperimentStore } from '../src/experiments/store';
import { ExperimentResults } from '../src/experiments/results';
import {
  initialCpuGenerator,
  initialMemoryGenerator,
  parseCpuGenerator,
  parseMemoryGenerator,
  presets,
} from '../src/experiments/generation';
import { GeneratedPreview } from '../src/experiments/generated-preview';
import { sample } from './fixtures/cpu-run';
import type {
  GeneratedCpuPreset,
  GeneratedMemoryLocality,
  GenerationResult,
  CpuGenerationError,
} from '../src/types/generated/inputs';

const cpu: GeneratedCpuPreset = {
  config: { preset: 'mixedBurstLengths', seed: 42, processCount: 7 },
  generatorVersion: 'cpu-chacha8-v1',
  presetVersion: 'cpu-presets-v1',
  processes: [
    [87, 100],
    [1, 3],
    [86, 46],
    [75, 34],
    [28, 95],
    [58, 16],
    [26, 56],
  ].map(([arrivalTime, cpuBurst], i) => ({
    id: `P${i + 1}`,
    arrivalTime,
    cpuBurst,
  })),
};
const memory: GeneratedMemoryLocality = {
  config: {
    seed: 42,
    referenceCount: 12,
    pageCount: 20,
    workingSetSize: 4,
    phaseLength: 5,
    hotAccessPercentage: 80,
  },
  pattern: 'localityHeavy',
  generatorVersion: 'memory-locality-chacha8-v1',
  references: [2, 18, 19, 17, 6, 15, 15, 15, 12, 9, 5, 4],
};
function worker() {
  return {
    generateCpu: vi
      .fn()
      .mockResolvedValue({ status: 'completed', result: cpu }),
    generateCpuPreset: vi
      .fn()
      .mockResolvedValue({ status: 'completed', result: cpu }),
    generateMemory: vi
      .fn()
      .mockResolvedValue({ status: 'completed', result: memory }),
    generateMemoryPattern: vi
      .fn()
      .mockResolvedValue({ status: 'completed', result: memory }),
    generateMemoryLocality: vi
      .fn()
      .mockResolvedValue({ status: 'completed', result: memory }),
    cancelExecutions: vi.fn().mockResolvedValue(undefined),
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
          hits: 0,
          faults: 12,
          evictions: 0,
          hitRate: 0,
          faultRate: 1,
        },
      },
    }),
    dispose: vi.fn(),
  };
}
const startup = vi.hoisted(() => ({ fail: false }));
const clients = vi.hoisted(() => [] as ReturnType<typeof worker>[]);
vi.mock('../src/validation/client', () => ({
  ValidationWorkerClient: class {
    constructor() {
      if (startup.fail) {
        startup.fail = false;
        throw new Error('Could not start worker');
      }
      const client = worker();
      clients.push(client);
      return client;
    }
  },
}));
beforeEach(() => {
  clients.length = 0;
  startup.fail = false;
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

test('CPU default and every preset serialize only the Rust configuration', () => {
  expect(initialCpuGenerator()).toMatchObject({
    kind: 'mixedBurstLengths',
    seed: '42',
    processCount: '100',
  });
  for (const { value } of presets)
    expect(
      parseCpuGenerator({ ...initialCpuGenerator(), kind: value }).job,
    ).toEqual({
      kind: 'generateCpuPreset',
      input: { preset: value, seed: 42, processCount: 100 },
    });
  expect(
    parseCpuGenerator({ ...initialCpuGenerator(), kind: 'uniform' }).job,
  ).toEqual({
    kind: 'generateCpu',
    input: {
      seed: 42,
      processCount: 100,
      maxArrivalTime: 100,
      minCpuBurst: 1,
      maxCpuBurst: 100,
    },
  });
});
test('every memory pattern serializes relevant settings only, including seed-free patterns', () => {
  const draft = initialMemoryGenerator();
  expect(parseMemoryGenerator(draft).job).toEqual({
    kind: 'generateMemory',
    input: { seed: 42, referenceCount: 1000, pageCount: 64 },
  });
  expect(
    parseMemoryGenerator({ ...draft, kind: 'sequential', seed: '-' }).job,
  ).toEqual({
    kind: 'generateMemoryPattern',
    input: {
      type: 'sequential',
      referenceCount: 1000,
      pageCount: 64,
      startingPage: 0,
    },
  });
  expect(
    parseMemoryGenerator({
      ...draft,
      kind: 'repeated',
      pattern: '4,0 4',
      pageCount: '-',
      seed: '-',
    }).job,
  ).toEqual({
    kind: 'generateMemoryPattern',
    input: { type: 'repeated', referenceCount: 1000, pattern: [4, 0, 4] },
  });
  expect(parseMemoryGenerator({ ...draft, kind: 'localityHeavy' }).job).toEqual(
    {
      kind: 'generateMemoryLocality',
      input: {
        seed: 42,
        referenceCount: 1000,
        pageCount: 64,
        workingSetSize: 8,
        phaseLength: 100,
        hotAccessPercentage: 80,
      },
    },
  );
});
test.each(['', '-', '1.5', '1e3', '0x10', ' 42 ', '9007199254740992'])(
  'strict numeric parsing preserves invalid raw draft %j',
  async (text) => {
    const store = createExperimentStore();
    const client = worker();
    store.getState().setInputMode('generated');
    store
      .getState()
      .editCpuGenerator({ ...store.getState().cpu.generator, seed: text });
    await store.getState().generate(client);
    expect(store.getState().cpu.generator.seed).toBe(text);
    expect(store.getState().cpu.generationFields['/seed']).toBeTruthy();
    expect(client.generateCpuPreset).not.toHaveBeenCalled();
    expect(
      parseMemoryGenerator({
        ...initialMemoryGenerator(),
        referenceCount: text,
      }).fields['/referenceCount'],
    ).toBeTruthy();
  },
);
test('repeated parser retains order, rejects malformed input and bounds supplied pattern', () => {
  for (const pattern of ['1,,2', '1,', '-1', '1.2'])
    expect(
      parseMemoryGenerator({
        ...initialMemoryGenerator(),
        kind: 'repeated',
        pattern,
      }).fields['/pattern'],
    ).toBeTruthy();
  expect(
    parseMemoryGenerator({
      ...initialMemoryGenerator(),
      kind: 'repeated',
      pattern: '1 '.repeat(100001),
    }).fields['/pattern'],
  ).toMatch(/100,000/);
  expect(
    parseMemoryGenerator({
      ...initialMemoryGenerator(),
      kind: 'repeated',
      pattern: '',
    }).job,
  ).toEqual({
    kind: 'generateMemoryPattern',
    input: { type: 'repeated', referenceCount: 1000, pattern: [] },
  });
});
test.each(['cpu', 'memory'] as const)(
  '%s materializes once, reuses identical frozen inputs across algorithms and repeated comparisons, and retains provenance',
  async (module) => {
    const store = createExperimentStore();
    const client = worker();
    store.getState().switchModule(module);
    store.getState().setInputMode('generated');
    await store.getState().run(client);
    expect(store.getState()[module].error).toMatch(/Generate/);
    await store.getState().generate(client);
    expect(client.executeCpu).not.toHaveBeenCalled();
    expect(client.executeMemory).not.toHaveBeenCalled();
    const generated = store.getState()[module].materialized!;
    if (module === 'cpu')
      store
        .getState()
        .editCpu({ ...store.getState().cpu.draft, overhead: '2' });
    else
      store
        .getState()
        .editMemory({ ...store.getState().memory.draft, frames: '4' });
    expect(store.getState()[module].materialized).toBe(generated);
    store
      .getState()
      .select(
        module,
        module === 'cpu'
          ? ['mlfq', 'roundRobin', 'srtf', 'sjf', 'fcfs']
          : ['clock', 'optimal', 'lru', 'fifo'],
      );
    await store.getState().run(client);
    await store.getState().run(client);
    expect(store.getState()[module].comparison!.snapshot.provenance).toBe(
      generated,
    );
    const calls =
      module === 'cpu'
        ? client.executeCpu.mock.calls
        : client.executeMemory.mock.calls;
    for (const [input, options] of calls) {
      expect(module === 'cpu' ? input.processes : input.references).toBe(
        module === 'cpu' ? cpu.processes : memory.references,
      );
      expect(
        Object.isFrozen(module === 'cpu' ? input.processes : input.references),
      ).toBe(true);
      expect(options).toEqual({ outputMode: 'summary' });
    }
    expect(
      module === 'cpu' ? client.generateCpuPreset : client.generateMemory,
    ).toHaveBeenCalledTimes(1);
    if (module === 'cpu')
      store
        .getState()
        .editCpuGenerator({ ...store.getState().cpu.generator, seed: '43' });
    else
      store.getState().editMemoryGenerator({
        ...store.getState().memory.generator,
        seed: '43',
      });
    expect(store.getState()[module].materialized).toBeUndefined();
    expect(store.getState()[module].comparison).toBeUndefined();
    await store.getState().run(client);
    expect(store.getState()[module].error).toMatch(/Generate/);
  },
);
test.each(['settings', 'source', 'module', 'unmount'] as const)(
  '%s changes discard stale generation without launching a comparison',
  async (change) => {
    const store = createExperimentStore();
    const client = worker();
    const pending =
      deferred<GenerationResult<GeneratedCpuPreset, CpuGenerationError>>();
    client.generateCpuPreset.mockReturnValueOnce(pending.promise);
    store.getState().setInputMode('generated');
    const run = store.getState().generate(client);
    await store.getState().generate(client);
    expect(client.generateCpuPreset).toHaveBeenCalledTimes(1);
    if (change === 'settings')
      store
        .getState()
        .editCpuGenerator({ ...store.getState().cpu.generator, seed: '3' });
    if (change === 'source') {
      store.getState().setInputMode('manual');
      store.getState().setInputMode('generated');
    }
    if (change === 'module') {
      store.getState().switchModule('memory');
      store.getState().switchModule('cpu');
    }
    if (change === 'unmount') store.getState().abandon();
    pending.resolve({ status: 'completed', result: cpu });
    await run;
    expect(store.getState().cpu.materialized).toBeUndefined();
    expect(store.getState().busy).toBe(false);
    expect(client.executeCpu).not.toHaveBeenCalled();
  },
);
test('algorithm edits during generation retain the result while settings edits invalidate it', async () => {
  const store = createExperimentStore();
  const client = worker();
  const pending =
    deferred<GenerationResult<GeneratedCpuPreset, CpuGenerationError>>();
  client.generateCpuPreset.mockReturnValueOnce(pending.promise);
  store.getState().setInputMode('generated');
  const run = store.getState().generate(client);
  store.getState().editCpu({ ...store.getState().cpu.draft, overhead: '4' });
  pending.resolve({ status: 'completed', result: cpu });
  await run;
  expect(store.getState().cpu.materialized?.workload).toBe(cpu);
});
test('Rust field errors, atomic failures and worker errors are retained without workloads', async () => {
  const store = createExperimentStore();
  const client = worker();
  store.getState().setInputMode('generated');
  client.generateCpuPreset.mockResolvedValueOnce({
    status: 'failed',
    error: {
      type: 'invalidConfiguration',
      errors: [{ field: '/processCount', code: 'ExceedsProcessLimit' }],
    },
  });
  await store.getState().generate(client);
  expect(store.getState().cpu.generationFields['/processCount']).toMatch(
    /10,000/,
  );
  expect(store.getState().cpu.materialized).toBeUndefined();
  client.generateCpuPreset.mockRejectedValueOnce(new Error('offline'));
  await store.getState().generate(client);
  expect(store.getState().cpu.generationError).toMatch(
    /Worker failure: offline/,
  );
  client.generateCpuPreset.mockResolvedValueOnce({
    status: 'malformed',
    error: { message: 'bad config' },
  });
  await store.getState().generate(client);
  expect(store.getState().cpu.generationError).toBe('bad config');
});
test('manual drafts survive source changes; generation and execution remain explicit actions', async () => {
  render(<ExperimentScreen />);
  const first = screen.getByRole('group', { name: 'Process 1' });
  fireEvent.change(within(first).getByLabelText('CPU burst'), {
    target: { value: '17' },
  });
  fireEvent.change(screen.getByLabelText('Workload source'), {
    target: { value: 'generated' },
  });
  expect(screen.getByLabelText('CPU workload')).toHaveValue(
    'mixedBurstLengths',
  );
  expect(screen.getByLabelText('Process count')).toHaveValue('100');
  expect(
    screen.getByRole('button', { name: 'Compare algorithms' }),
  ).toBeDisabled();
  fireEvent.change(screen.getByLabelText('Process count'), {
    target: { value: '7' },
  });
  expect(clients).toHaveLength(0);
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Generate workload' }));
  });
  expect(clients[0].generateCpuPreset).toHaveBeenCalledWith({
    preset: 'mixedBurstLengths',
    seed: 42,
    processCount: 7,
  });
  expect(clients[0].executeCpu).not.toHaveBeenCalled();
  expect(screen.getByText('Total: 7 processes.')).toBeVisible();
  expect(
    screen.getByRole('button', { name: 'Compare algorithms' }),
  ).toBeEnabled();
  fireEvent.change(screen.getByLabelText('Context-switch overhead'), {
    target: { value: '3' },
  });
  expect(screen.getByText('Total: 7 processes.')).toBeVisible();
  fireEvent.change(screen.getByLabelText('Seed'), { target: { value: '43' } });
  expect(screen.queryByText('Total: 7 processes.')).not.toBeInTheDocument();
  expect(
    screen.getByRole('button', { name: 'Compare algorithms' }),
  ).toBeDisabled();
  fireEvent.change(screen.getByLabelText('Workload source'), {
    target: { value: 'manual' },
  });
  expect(
    within(screen.getByRole('group', { name: 'Process 1' })).getByLabelText(
      'CPU burst',
    ),
  ).toHaveValue('17');
  fireEvent.change(screen.getByLabelText('Experiment module'), {
    target: { value: 'memory' },
  });
  fireEvent.change(screen.getByLabelText('Reference string'), {
    target: { value: '9, 8' },
  });
  fireEvent.change(screen.getByLabelText('Workload source'), {
    target: { value: 'generated' },
  });
  expect(screen.getByLabelText('Memory pattern')).toHaveValue('uniform');
  expect(screen.getByLabelText('Reference count')).toHaveValue('1000');
  for (const kind of ['uniform', 'sequential', 'repeated', 'localityHeavy']) {
    fireEvent.change(screen.getByLabelText('Memory pattern'), {
      target: { value: kind },
    });
    expect(screen.queryByLabelText('Seed') !== null).toBe(
      ['uniform', 'localityHeavy'].includes(kind),
    );
    expect(screen.queryByLabelText('Starting page') !== null).toBe(
      kind === 'sequential',
    );
    expect(screen.queryByLabelText('Repeated pattern') !== null).toBe(
      kind === 'repeated',
    );
    expect(screen.queryByLabelText('Working-set size') !== null).toBe(
      kind === 'localityHeavy',
    );
  }
  fireEvent.change(screen.getByLabelText('Workload source'), {
    target: { value: 'manual' },
  });
  expect(screen.getByLabelText('Reference string')).toHaveValue('9, 8');
});
test('previews and completed result snapshots stay bounded and missing metadata is not invented', async () => {
  const largeCpu = {
    ...cpu,
    processes: Array.from({ length: 1000 }, (_, i) => ({
      id: `P${i + 1}`,
      arrivalTime: 0,
      cpuBurst: 1,
    })),
  };
  const view = render(
    <GeneratedPreview value={{ module: 'cpu', workload: largeCpu }} />,
  );
  expect(screen.getAllByRole('row')).toHaveLength(13);
  expect(screen.getByText('Total: 1,000 processes.')).toBeVisible();
  expect(
    screen.getByText('Preview: entries 1–12 of 1,000, in generation order.'),
  ).toBeVisible();
  view.unmount();
  const store = createExperimentStore();
  const client = worker();
  client.generateCpuPreset.mockResolvedValueOnce({
    status: 'completed',
    result: largeCpu,
  });
  store.getState().setInputMode('generated');
  await store.getState().generate(client);
  await store.getState().run(client);
  render(<ExperimentResults comparison={store.getState().cpu.comparison!} />);
  expect(screen.getAllByRole('table', { hidden: true })).toHaveLength(3);
  expect(
    screen
      .getByRole('table', {
        name: 'Generated process preview (simulated ticks)',
        hidden: true,
      })
      .querySelectorAll('tbody tr'),
  ).toHaveLength(12);
});
test('Strict Mode unmount disposes pending generation and ignores its response', async () => {
  const view = render(
    <StrictMode>
      <ExperimentScreen />
    </StrictMode>,
  );
  fireEvent.change(screen.getByLabelText('Workload source'), {
    target: { value: 'generated' },
  });
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Generate workload' }));
  });
  const pending =
    deferred<GenerationResult<GeneratedCpuPreset, CpuGenerationError>>();
  clients[0].generateCpuPreset.mockReturnValueOnce(pending.promise);
  fireEvent.click(screen.getByRole('button', { name: 'Generate workload' }));
  view.unmount();
  expect(clients[0].dispose).toHaveBeenCalledTimes(1);
  await act(async () => {
    pending.resolve({ status: 'completed', result: cpu });
  });
  expect(clients[0].executeCpu).not.toHaveBeenCalled();
});

test('CPU controls expose every preset and only show range fields for uniform generation', () => {
  render(<ExperimentScreen />);
  fireEvent.change(screen.getByLabelText('Workload source'), {
    target: { value: 'generated' },
  });
  for (const { value } of presets) {
    fireEvent.change(screen.getByLabelText('CPU workload'), {
      target: { value },
    });
    expect(screen.getByLabelText('CPU workload')).toHaveValue(value);
    expect(
      screen.queryByLabelText('Maximum arrival time'),
    ).not.toBeInTheDocument();
    reveal(screen.getByLabelText('Seed'));
    expect(screen.getByLabelText('Seed')).toBeVisible();
    expect(screen.getByLabelText('Process count')).toBeVisible();
  }
  fireEvent.change(screen.getByLabelText('CPU workload'), {
    target: { value: 'uniform' },
  });
  for (const label of [
    'Maximum arrival time',
    'Minimum CPU burst',
    'Maximum CPU burst',
  ])
    expect(screen.getByLabelText(label)).toBeVisible();
  expect(
    screen.queryByRole('option', { name: /I\/O-bound/i }),
  ).not.toBeInTheDocument();
});

test('reference previews and configuration patterns stay bounded; missing versions remain unavailable', () => {
  const references = Array.from({ length: 1000 }, (_, index) => index);
  render(
    <GeneratedPreview
      value={{
        module: 'memory',
        workload: {
          config: {
            type: 'repeated',
            referenceCount: 1000,
            pattern: references,
          },
          references,
          generatorVersion: '',
        },
      }}
    />,
  );
  expect(
    screen
      .getByLabelText('Generated reference preview')
      .textContent?.split(', '),
  ).toHaveLength(32);
  expect(
    screen.getByText('Preview: entries 1–32 of 1,000, in generation order.'),
  ).toBeVisible();
  fireEvent.click(screen.getByText('Reproducibility details'));
  expect(screen.getByText('Generator version: Not available')).toBeVisible();
  expect(
    screen.getByText(/preview of first 32 of 1000 configured pages/),
  ).toBeVisible();
});

test('memory generation edits discard stale responses and algorithm edits preserve completed materialization', async () => {
  const store = createExperimentStore();
  const client = worker();
  const pending = deferred<{
    status: 'completed';
    result: GeneratedMemoryLocality;
  }>();
  client.generateMemory.mockReturnValueOnce(pending.promise);
  store.getState().switchModule('memory');
  store.getState().setInputMode('generated');
  const first = store.getState().generate(client);
  store.getState().editMemoryGenerator({
    ...store.getState().memory.generator,
    pageCount: '65',
  });
  pending.resolve({ status: 'completed', result: memory });
  await first;
  expect(store.getState().memory.materialized).toBeUndefined();
  await store.getState().generate(client);
  const generated = store.getState().memory.materialized;
  store
    .getState()
    .editMemory({ ...store.getState().memory.draft, frames: '8' });
  store.getState().select('memory', ['fifo', 'clock']);
  expect(store.getState().memory.materialized).toBe(generated);
});

test('worker creation failures are displayed and generation can retry', async () => {
  render(<ExperimentScreen />);
  fireEvent.change(screen.getByLabelText('Workload source'), {
    target: { value: 'generated' },
  });
  startup.fail = true;
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Generate workload' }));
  });
  expect(screen.getByRole('alert')).toHaveTextContent(
    'Worker failure: Could not start worker',
  );
  expect(
    screen.getByRole('button', { name: 'Generate workload' }),
  ).toBeEnabled();
  expect(
    screen.getByRole('button', { name: 'Compare algorithms' }),
  ).toBeDisabled();
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Generate workload' }));
  });
  expect(screen.getByText('Total: 7 processes.')).toBeVisible();
});

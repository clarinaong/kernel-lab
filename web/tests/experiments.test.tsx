import { StrictMode } from 'react';
import {
  act,
  fireEvent,
  render,
  screen,
  within,
  waitFor,
} from '@testing-library/react';
import { beforeEach, expect, test, vi } from 'vitest';
import { createExperimentStore } from '../src/experiments/store';
import { ExperimentScreen } from '../src/experiments/screen';
import { ExperimentResults } from '../src/experiments/results';
import { sample } from './fixtures/cpu-run';
import type {
  CpuRunResult,
  MemoryRunResult,
} from '../src/types/generated/inputs';

const clients = vi.hoisted(
  () =>
    [] as {
      cancelExecutions: ReturnType<typeof vi.fn>;
      isDisposed: ReturnType<typeof vi.fn>;
      executeCpu: ReturnType<typeof vi.fn>;
      executeMemory: ReturnType<typeof vi.fn>;
      dispose: ReturnType<typeof vi.fn>;
    }[],
);
vi.mock('../src/validation/client', () => ({
  ValidationWorkerClient: class {
    isDisposed = vi.fn().mockReturnValue(false);
    cancelExecutions = vi.fn().mockResolvedValue(undefined);
    executeCpu = vi.fn().mockResolvedValue({
      status: 'failed',
      error: { type: 'executionLimitExceeded' },
    });
    executeMemory = vi.fn().mockResolvedValue({
      status: 'failed',
      error: { type: 'executionLimitExceeded' },
    });
    dispose = vi.fn();
    constructor() {
      clients.push(this);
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
const cpu: CpuRunResult = {
  status: 'completed',
  result: { ...sample().result, trace: null },
};
const memory: MemoryRunResult = {
  status: 'completed',
  result: {
    events: null,
    finalFrames: [],
    metrics: {
      processedReferences: 7,
      hits: 2,
      faults: 5,
      evictions: 2,
      hitRate: 2 / 7,
      faultRate: 5 / 7,
    },
  },
};
function client() {
  return {
    cancelExecutions: vi.fn().mockResolvedValue(undefined),
    executeCpu: vi.fn().mockResolvedValue(cpu),
    executeMemory: vi.fn().mockResolvedValue(memory),
  };
}
function deferred<T>() {
  let resolve!: (result: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

test('defaults, both configurations, conditional settings and independent drafts', () => {
  render(<ExperimentScreen />);
  expect(screen.getByLabelText('FCFS')).toBeChecked();
  expect(screen.getByLabelText('SJF')).toBeChecked();
  expect(screen.queryByLabelText('Time quantum')).not.toBeInTheDocument();
  fireEvent.click(screen.getByLabelText('Round Robin'));
  expect(screen.getByLabelText('Time quantum')).toHaveValue('2');
  fireEvent.click(screen.getByLabelText('MLFQ'));
  expect(screen.getByLabelText('Queue quantums')).toHaveValue('2, 4, 8');
  expect(screen.getByLabelText('Priority-boost interval')).toHaveValue('');
  fireEvent.change(screen.getByLabelText('Context-switch overhead'), {
    target: { value: '3' },
  });
  fireEvent.change(screen.getByLabelText('Experiment module'), {
    target: { value: 'memory' },
  });
  expect(screen.getByLabelText('FIFO')).toBeChecked();
  expect(screen.getByLabelText('LRU')).toBeChecked();
  expect(
    screen.getByText(/offline baseline using future knowledge/),
  ).toBeVisible();
  fireEvent.change(screen.getByLabelText('Number of page frames'), {
    target: { value: '4' },
  });
  fireEvent.change(screen.getByLabelText('Experiment module'), {
    target: { value: 'cpu' },
  });
  expect(screen.getByLabelText('Context-switch overhead')).toHaveValue('3');
  expect(screen.getByLabelText('Time quantum')).toHaveValue('2');
  fireEvent.change(screen.getByLabelText('Experiment module'), {
    target: { value: 'memory' },
  });
  expect(screen.getByLabelText('Number of page frames')).toHaveValue('4');
});

test.each(['cpu', 'memory'] as const)(
  '%s requires two policies and validates numeric edits before execution',
  async (module) => {
    const store = createExperimentStore();
    const worker = client();
    store.getState().switchModule(module);
    store.getState().select(module, module === 'cpu' ? ['fcfs'] : ['fifo']);
    await store.getState().run(worker);
    expect(store.getState()[module].error).toMatch(/at least two/);
    expect(worker.executeCpu).not.toHaveBeenCalled();
    expect(worker.executeMemory).not.toHaveBeenCalled();
    store
      .getState()
      .select(module, module === 'cpu' ? ['fcfs', 'sjf'] : ['fifo', 'lru']);
    if (module === 'cpu')
      store
        .getState()
        .editCpu({ ...store.getState().cpu.draft, overhead: '-' });
    else
      store
        .getState()
        .editMemory({ ...store.getState().memory.draft, references: '1,,2' });
    await store.getState().run(worker);
    expect(store.getState()[module].error).toBeTruthy();
    expect(worker.executeCpu).not.toHaveBeenCalled();
    expect(worker.executeMemory).not.toHaveBeenCalled();
  },
);

test('all CPU policies receive frozen identical ordered processes and overhead in summary mode', async () => {
  const store = createExperimentStore();
  const worker = client();
  store.getState().select('cpu', ['mlfq', 'sjf', 'roundRobin', 'srtf', 'fcfs']);
  store.getState().editCpu({ ...store.getState().cpu.draft, overhead: '3' });
  await store.getState().run(worker);
  const calls = worker.executeCpu.mock.calls;
  expect(calls.map(([input]) => input.algorithm)).toEqual([
    { type: 'fcfs' },
    { type: 'sjf' },
    { type: 'srtf' },
    { type: 'roundRobin', timeQuantum: 2 },
    { type: 'mlfq', timeQuantums: [2, 4, 8], priorityBoostInterval: null },
  ]);
  for (const [input, options] of calls) {
    expect(input.processes).toBe(calls[0][0].processes);
    expect(input.contextSwitchOverhead).toBe(3);
    expect(input.processes.map((p: { id: string }) => p.id)).toEqual([
      'P1',
      'P2',
      'P3',
    ]);
    expect(Object.isFrozen(input.processes[0])).toBe(true);
    expect(() => input.processes.reverse()).toThrow();
    expect(options).toEqual({ outputMode: 'summary' });
  }
  expect(store.getState().cpu.comparison?.status).toBe('success');
  expect(store.getState().cpu.comparison?.rows[0]).not.toHaveProperty('trace');
});

test('all memory policies share references and frames in stable order and summary mode', async () => {
  const store = createExperimentStore();
  const worker = client();
  store.getState().switchModule('memory');
  store.getState().select('memory', ['clock', 'optimal', 'lru', 'fifo']);
  await store.getState().run(worker);
  const calls = worker.executeMemory.mock.calls;
  expect(calls.map(([input]) => input.algorithm.type)).toEqual([
    'fifo',
    'lru',
    'optimal',
    'clock',
  ]);
  for (const [input, options] of calls) {
    expect(input.references).toBe(calls[0][0].references);
    expect(input.references).toEqual([1, 2, 3, 1, 4, 2, 5]);
    expect(Object.isFrozen(input.references)).toBe(true);
    expect(input.frameCount).toBe(3);
    expect(options).toEqual({ outputMode: 'summary' });
  }
});

test.each(['cpu', 'memory'] as const)(
  '%s continues expected errors but stops transport failures and marks remaining jobs',
  async (module) => {
    const store = createExperimentStore();
    const worker = client();
    store.getState().switchModule(module);
    const execute = module === 'cpu' ? worker.executeCpu : worker.executeMemory;
    execute.mockResolvedValueOnce({
      status: 'failed',
      error: { type: 'executionLimitExceeded' },
    });
    await store.getState().run(worker);
    expect(execute).toHaveBeenCalledTimes(2);
    expect(
      store.getState()[module].comparison?.rows.map((row) => row.status),
    ).toEqual(['failed', 'completed']);
    expect(store.getState()[module].comparison?.status).toBe('partial failure');
    execute.mockClear().mockRejectedValueOnce(new Error('offline'));
    await store.getState().run(worker);
    expect(execute).toHaveBeenCalledTimes(1);
    expect(
      store.getState()[module].comparison?.rows.map((row) => row.status),
    ).toEqual(['failed', 'not run']);
    expect(store.getState()[module].comparison?.rows[0].error).toMatch(
      /Worker failure: offline/,
    );
  },
);

test.each(['edit', 'switch', 'selection', 'unmount'] as const)(
  '%s invalidates pending responses and stops obsolete jobs, guarding duplicate runs',
  async (action) => {
    const store = createExperimentStore();
    const worker = client();
    const pending = deferred<CpuRunResult>();
    worker.executeCpu.mockReturnValueOnce(pending.promise);
    const first = store.getState().run(worker);
    await store.getState().run(worker);
    expect(worker.executeCpu).toHaveBeenCalledTimes(1);
    if (action === 'edit')
      store
        .getState()
        .editCpu({ ...store.getState().cpu.draft, overhead: '2' });
    if (action === 'switch') {
      store.getState().switchModule('memory');
      store.getState().switchModule('cpu');
    }
    if (action === 'selection') store.getState().select('cpu', ['sjf', 'srtf']);
    if (action === 'unmount') store.getState().abandon();
    expect(store.getState().cpu.comparison).toBeUndefined();
    pending.resolve(cpu);
    await first;
    expect(worker.executeCpu).toHaveBeenCalledTimes(1);
    expect(store.getState().cpu.comparison).toBeUndefined();
    expect(store.getState().busy).toBe(false);
  },
);

test('completed comparisons survive module switching separately; edits clear only affected results', async () => {
  const store = createExperimentStore();
  const worker = client();
  await store.getState().run(worker);
  const saved = store.getState().cpu.comparison;
  store.getState().switchModule('memory');
  await store.getState().run(worker);
  expect(store.getState().memory.comparison?.snapshot.module).toBe('memory');
  store
    .getState()
    .editMemory({ ...store.getState().memory.draft, frames: '5' });
  expect(store.getState().memory.comparison).toBeUndefined();
  store.getState().switchModule('cpu');
  expect(store.getState().cpu.comparison).toBe(saved);
});

test('empty workloads are sent intact; missing metrics are never shown as zero', async () => {
  const store = createExperimentStore();
  const worker = client();
  store.getState().editCpu({ ...store.getState().cpu.draft, processes: [] });
  await store.getState().run(worker);
  expect(worker.executeCpu.mock.calls[0][0].processes).toEqual([]);
  store.getState().switchModule('memory');
  store
    .getState()
    .editMemory({ ...store.getState().memory.draft, references: '' });
  await store.getState().run(worker);
  expect(worker.executeMemory.mock.calls[0][0].references).toEqual([]);
  const comparison = store.getState().memory.comparison!;
  render(
    <ExperimentResults
      comparison={{
        ...comparison,
        rows: [
          { policy: 'fifo', label: 'FIFO', status: 'failed', error: 'limit' },
        ],
      }}
    />,
  );
  const table = screen.getByRole('table', {
    name: 'Page replacement algorithm comparison',
  });
  expect(within(table).getAllByText('Not available')).toHaveLength(6);
  expect(screen.getByText('No chart data available')).toBeVisible();
});

test('Strict Mode cleanup disposes pending owned workers, ignores responses and supports fresh mounts', async () => {
  const view = render(
    <StrictMode>
      <ExperimentScreen />
    </StrictMode>,
  );
  expect(clients).toHaveLength(0);
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Compare algorithms' }));
  });
  expect(clients).toHaveLength(1);
  await waitFor(() =>
    expect(
      screen.getByRole('button', { name: 'Compare algorithms' }),
    ).toBeEnabled(),
  );
  const pending = deferred<CpuRunResult>();
  clients[0].executeCpu.mockReturnValueOnce(pending.promise);
  fireEvent.click(screen.getByRole('button', { name: 'Compare algorithms' }));
  expect(
    screen.getByRole('button', { name: 'Compare algorithms' }),
  ).toBeDisabled();
  view.unmount();
  expect(clients[0].dispose).toHaveBeenCalledTimes(1);
  await act(async () => {
    pending.resolve(cpu);
  });
  expect(clients[0].executeCpu).toHaveBeenCalledTimes(3);
  render(
    <StrictMode>
      <ExperimentScreen />
    </StrictMode>,
  );
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Compare algorithms' }));
  });
  expect(clients).toHaveLength(2);
});

test('obsolete memory responses and failures never launch hidden jobs or mix module results', async () => {
  const store = createExperimentStore();
  const worker = client();
  store.getState().switchModule('memory');
  const pending = deferred<MemoryRunResult>();
  worker.executeMemory.mockReturnValueOnce(pending.promise);
  const run = store.getState().run(worker);
  store
    .getState()
    .editMemory({ ...store.getState().memory.draft, references: '4 5' });
  store.getState().switchModule('cpu');
  await store.getState().run(worker);
  expect(worker.executeCpu).not.toHaveBeenCalled();
  pending.reject(new Error('obsolete failure'));
  await run;
  expect(worker.executeMemory).toHaveBeenCalledTimes(1);
  expect(store.getState().memory.comparison).toBeUndefined();
  expect(store.getState().cpu.comparison).toBeUndefined();
  await store.getState().run(worker);
  expect(store.getState().cpu.comparison?.status).toBe('success');
});

test('old cleanup responses cannot clear a new run’s busy state', async () => {
  const store = createExperimentStore();
  const worker = client();
  const old = deferred<CpuRunResult>();
  const fresh = deferred<CpuRunResult>();
  worker.executeCpu
    .mockReturnValueOnce(old.promise)
    .mockReturnValueOnce(fresh.promise);
  const first = store.getState().run(worker);
  store.getState().abandon();
  const second = store.getState().run(worker);
  old.resolve(cpu);
  await first;
  expect(store.getState().busy).toBe(true);
  fresh.resolve(cpu);
  await second;
  expect(store.getState().busy).toBe(false);
  expect(worker.executeCpu).toHaveBeenCalledTimes(3);
});

test('malformed and semantic engine errors stay associated with their algorithms', async () => {
  const store = createExperimentStore();
  const worker = client();
  worker.executeCpu
    .mockResolvedValueOnce({
      status: 'malformed',
      error: { message: 'Malformed workload' },
    })
    .mockResolvedValueOnce({
      status: 'failed',
      error: {
        type: 'invalidInput',
        errors: [{ field: '/processes/0/id', code: 'BlankIdentifier' }],
      },
    });
  await store.getState().run(worker);
  const rows = store.getState().cpu.comparison!.rows;
  expect(rows[0].error).toBe('Malformed workload');
  expect(rows[1].error).toContain(
    'Process 1 identifier: Enter a process identifier.',
  );
  expect(
    rows.every((row) => row.status === 'failed' && row.cpu === undefined),
  ).toBe(true);
});

test('selected policy-specific settings are sent while hidden invalid settings are ignored', async () => {
  const store = createExperimentStore();
  const worker = client();
  store
    .getState()
    .editCpu({ ...store.getState().cpu.draft, quantum: '-', quantums: '-' });
  await store.getState().run(worker);
  expect(store.getState().cpu.comparison?.status).toBe('success');
  store.getState().select('cpu', ['roundRobin', 'mlfq']);
  await store.getState().run(worker);
  expect(store.getState().cpu.error).toBeTruthy();
  expect(worker.executeCpu).toHaveBeenCalledTimes(2);
  store.getState().editCpu({
    ...store.getState().cpu.draft,
    quantum: '3',
    quantums: '1, 3, 5',
    boost: '10',
  });
  await store.getState().run(worker);
  expect(
    worker.executeCpu.mock.calls.slice(-2).map(([input]) => input.algorithm),
  ).toEqual([
    { type: 'roundRobin', timeQuantum: 3 },
    { type: 'mlfq', timeQuantums: [1, 3, 5], priorityBoostInterval: 10 },
  ]);
});

test('transport failure retires the owned worker and retry creates a fresh one', async () => {
  render(<ExperimentScreen />);
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Compare algorithms' }));
  });
  await waitFor(() =>
    expect(
      screen.getByRole('button', { name: 'Compare algorithms' }),
    ).toBeEnabled(),
  );
  clients[0].executeCpu.mockRejectedValueOnce(new Error('broken transport'));
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Compare algorithms' }));
  });
  expect(clients[0].dispose).toHaveBeenCalledTimes(1);
  expect(screen.getByRole('status')).toHaveTextContent(
    'Comparison finished with failures',
  );
  expect(
    screen.getByText('failed: Worker failure: broken transport'),
  ).toBeVisible();
  expect(screen.getByText('not run', { exact: true })).toBeVisible();
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Compare algorithms' }));
  });
  expect(clients).toHaveLength(2);
});

test('cancellation is acknowledged before terminal state, preserves completed results, ignores late progress and permits restart', async () => {
  const store = createExperimentStore();
  const worker = client();
  const active = deferred<CpuRunResult>();
  const ack = deferred<void>();
  worker.executeCpu
    .mockResolvedValueOnce(cpu)
    .mockReturnValueOnce(active.promise);
  worker.cancelExecutions.mockReturnValueOnce(ack.promise);
  const run = store.getState().run(worker);
  await waitFor(() => expect(worker.executeCpu).toHaveBeenCalledTimes(2));
  const control = worker.executeCpu.mock.calls[1][2];
  control.onProgress({
    phase: 'execution',
    completed: 1,
    total: 3,
    preprocessed: 3,
    workUnits: 20,
  });
  expect(store.getState().cpu.comparison?.progress?.completed).toBe(1);
  const cancel = store.getState().cancel();
  expect(store.getState().cpu.comparison?.status).toBe('cancelling');
  expect(store.getState().busy).toBe(true);
  active.resolve(cpu);
  await run;
  expect(store.getState().cpu.comparison?.status).toBe('cancelling');
  control.onProgress({
    phase: 'finalizing',
    completed: 3,
    total: 3,
    preprocessed: 3,
    workUnits: 50,
  });
  expect(store.getState().cpu.comparison?.progress?.completed).toBe(1);
  ack.resolve();
  await cancel;
  expect(store.getState().cpu.comparison?.status).toBe('cancelled');
  expect(
    store.getState().cpu.comparison?.rows.map((row) => row.status),
  ).toEqual(['completed', 'cancelled']);
  expect(store.getState().cpu.comparison?.rows[0].cpu).toBeTruthy();
  expect(store.getState().cpu.comparison?.rows[1].cpu).toBeUndefined();
  await store.getState().run(worker);
  expect(store.getState().cpu.comparison?.status).toBe('success');
});

test('cancelling between algorithm jobs prevents the next request', async () => {
  vi.useFakeTimers();
  try {
    const store = createExperimentStore();
    const worker = client();
    const run = store.getState().run(worker);
    await Promise.resolve();
    expect(worker.executeCpu).toHaveBeenCalledTimes(1);
    await store.getState().cancel();
    await vi.runAllTimersAsync();
    await run;
    expect(worker.executeCpu).toHaveBeenCalledTimes(1);
    expect(
      store.getState().cpu.comparison?.rows.map((row) => row.status),
    ).toEqual(['completed', 'not run']);
  } finally {
    vi.useRealTimers();
  }
});

test.each(['edit', 'module', 'unmount'] as const)(
  '%s actively requests cancellation and ignores stale progress',
  async (change) => {
    const store = createExperimentStore();
    const worker = client();
    const pending = deferred<CpuRunResult>();
    const ack = deferred<void>();
    worker.executeCpu.mockReturnValueOnce(pending.promise);
    worker.cancelExecutions.mockReturnValueOnce(ack.promise);
    const run = store.getState().run(worker);
    const control = worker.executeCpu.mock.calls[0][2];
    if (change === 'edit')
      store
        .getState()
        .editCpu({ ...store.getState().cpu.draft, overhead: '1' });
    if (change === 'module') store.getState().switchModule('memory');
    if (change === 'unmount') store.getState().abandon();
    expect(worker.cancelExecutions).toHaveBeenCalledTimes(1);
    control.onProgress({
      phase: 'execution',
      completed: 1,
      total: 3,
      preprocessed: 3,
      workUnits: 10,
    });
    expect(store.getState().cpu.comparison).toBeUndefined();
    ack.resolve();
    pending.resolve(cpu);
    await run;
    expect(worker.executeCpu).toHaveBeenCalledTimes(1);
  },
);

test('Cancel remains focused through confirmation and progress updates are not live announcements', async () => {
  render(
    <StrictMode>
      <ExperimentScreen />
    </StrictMode>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Compare algorithms' }));
  const cancel = screen.getByRole('button', { name: 'Cancel comparison' });
  cancel.focus();
  fireEvent.click(cancel);
  expect(screen.getByRole('status')).toHaveTextContent('Cancelling');
  await waitFor(() =>
    expect(screen.getByRole('button', { name: 'Cancelled' })).toHaveFocus(),
  );
  expect(screen.getByRole('status')).toHaveTextContent('Comparison cancelled');
});

test('a disposed worker is recreated lazily after confirmed cancellation', async () => {
  render(<ExperimentScreen />);
  fireEvent.click(screen.getByRole('button', { name: 'Compare algorithms' }));
  const old = clients[0];
  old.cancelExecutions.mockImplementationOnce(async () => {
    old.isDisposed.mockReturnValue(true);
  });
  fireEvent.click(screen.getByRole('button', { name: 'Cancel comparison' }));
  await waitFor(() =>
    expect(screen.getByRole('status')).toHaveTextContent(
      'Comparison cancelled',
    ),
  );
  expect(clients).toHaveLength(1);
  fireEvent.click(screen.getByRole('button', { name: 'Compare algorithms' }));
  expect(clients).toHaveLength(2);
});

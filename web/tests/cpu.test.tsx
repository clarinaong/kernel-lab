import { reveal } from './reveal-details';
import { sample } from './fixtures/cpu-run';
import { StrictMode } from 'react';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, expect, test, vi } from 'vitest';
import { CpuScreen } from '../src/cpu/screen';
import { initialDraft, parseDraft } from '../src/cpu/draft';
import { createCpuStore } from '../src/cpu/store';
import type { CpuRunResult } from '../src/types/generated/inputs';

const clients = vi.hoisted(
  () =>
    [] as {
      executeCpu: ReturnType<typeof vi.fn>;
      dispose: ReturnType<typeof vi.fn>;
    }[],
);
vi.mock('../src/validation/client', () => ({
  ValidationWorkerClient: class {
    executeCpu = vi.fn().mockResolvedValue({
      status: 'malformed',
      error: { message: 'bad input' },
    });
    dispose = vi.fn();
    constructor() {
      clients.push(this);
    }
  },
}));

const completed: CpuRunResult = {
  status: 'completed',
  result: {
    trace: {
      events: [],
      intervals: [
        { type: 'execution', processId: 'P1', start: 0, end: 5 },
        { type: 'execution', processId: 'P2', start: 5, end: 7 },
        { type: 'execution', processId: 'P3', start: 7, end: 8 },
      ],
    },
    finalTime: 8,
    metrics: [
      {
        processId: 'P1',
        completionTime: 5,
        turnaroundTime: 5,
        waitingTime: 0,
        responseTime: 0,
      },
      {
        processId: 'P2',
        completionTime: 7,
        turnaroundTime: 6,
        waitingTime: 4,
        responseTime: 4,
      },
      {
        processId: 'P3',
        completionTime: 8,
        turnaroundTime: 6,
        waitingTime: 5,
        responseTime: 5,
      },
    ],
    aggregates: {
      completedProcesses: 3,
      totalDuration: 8,
      busyTime: 8,
      idleTime: 0,
      contextSwitchTime: 0,
      contextSwitchCount: 2,
      cpuUtilization: 1,
      throughput: 0.375,
      waiting: { mean: 3, p50: 4, p95: 5 },
      turnaround: { mean: 17 / 3, p50: 6, p95: 6 },
      response: { mean: 3, p50: 4, p95: 5 },
    },
  },
};
function deferred() {
  let resolve!: (value: CpuRunResult) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<CpuRunResult>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
function run() {
  fireEvent.click(screen.getByRole('button', { name: 'Run simulation' }));
}
function row(index: number) {
  return within(screen.getByRole('group', { name: `Process ${index}` }));
}
function edit(label: string, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}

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

test.each([
  '',
  ' ',
  '1.5',
  '-1',
  '+1',
  '1e2',
  '0x10',
  '2.',
  '9007199254740992',
  'Infinity',
])('strict numeric parsing rejects %j before engine submission', (text) => {
  const draft = initialDraft();
  draft.processes[0].arrivalTime = text;
  expect(parseDraft(draft).errors).toHaveProperty('/processes/0/arrivalTime');
});

test('parsing leaves positivity, identifiers, and empty workloads to Rust and ignores hidden settings', () => {
  const draft = initialDraft();
  draft.processes = [];
  draft.quantum = '';
  draft.quantums = 'invalid';
  expect(parseDraft(draft).input).toEqual({
    processes: [],
    algorithm: { type: 'fcfs' },
    contextSwitchOverhead: 0,
  });
  draft.policy = 'mlfq';
  draft.quantums = '2, 4, 8';
  expect(parseDraft(draft).input?.algorithm).toEqual({
    type: 'mlfq',
    timeQuantums: [2, 4, 8],
    priorityBoostInterval: null,
  });
  draft.boost = '0';
  expect(parseDraft(draft).input?.algorithm).toMatchObject({
    priorityBoostInterval: 0,
  });
  draft.quantums = '2,,4';
  expect(parseDraft(draft).errors).toHaveProperty('/algorithm/timeQuantums/1');
  draft.quantums = '';
  draft.boost = '';
  expect(parseDraft(draft).input?.algorithm).toMatchObject({
    timeQuantums: [],
  });
});

test('edits raw values and retains row DOM identity across identifier changes and removals', () => {
  render(<CpuScreen />);
  expect(clients).toHaveLength(0);
  expect(screen.queryByRole('table')).not.toBeInTheDocument();
  const second = row(2).getByLabelText('Identifier');
  fireEvent.change(second, { target: { value: 'Renamed' } });
  expect(row(2).getByLabelText('Identifier')).toBe(second);
  fireEvent.change(row(2).getByLabelText('CPU burst'), {
    target: { value: '' },
  });
  expect(row(2).getByLabelText('CPU burst')).toHaveValue('');
  fireEvent.click(screen.getByRole('button', { name: 'Remove process 1' }));
  expect(row(1).getByLabelText('Identifier')).toBe(second);
  expect(second).toHaveValue('Renamed');
  expect(row(1).getByLabelText('CPU burst')).toHaveValue('');
  fireEvent.click(screen.getByRole('button', { name: 'Add process' }));
  expect(row(3).getByLabelText('Identifier')).toHaveValue('');
  expect(row(3).getByLabelText('Arrival time')).toHaveValue('0');
});

test('shows only selected policy controls, preserves settings, and associates parse errors', () => {
  render(<CpuScreen />);
  expect(screen.getByLabelText('Scheduling algorithm')).toHaveValue('fcfs');
  expect(screen.getByLabelText('Context-switch overhead')).toHaveValue('0');
  expect(screen.queryByLabelText('Time quantum')).not.toBeInTheDocument();
  for (const policy of ['sjf', 'srtf', 'roundRobin', 'mlfq']) {
    edit('Scheduling algorithm', policy);
    expect(screen.queryByLabelText('Time quantum') !== null).toBe(
      policy === 'roundRobin',
    );
    expect(screen.queryByLabelText('Queue quantums') !== null).toBe(
      policy === 'mlfq',
    );
  }
  expect(screen.getByLabelText('Queue quantums')).toHaveValue('2, 4, 8');
  expect(screen.getByLabelText('Priority-boost interval')).toHaveValue('');
  edit('Queue quantums', '2,,4');
  run();
  expect(screen.getByLabelText('Queue quantums')).toHaveAttribute(
    'aria-invalid',
    'true',
  );
  expect(screen.getByLabelText('Queue quantums')).toHaveAccessibleDescription(
    expect.stringContaining('Enter a whole number'),
  );
  expect(clients).toHaveLength(0);
  edit('Scheduling algorithm', 'roundRobin');
  expect(screen.getByLabelText('Time quantum')).toHaveValue('2');
  edit('Time quantum', '');
  run();
  expect(screen.getByRole('alert')).toHaveTextContent(
    'Check the marked fields',
  );
  expect(screen.getByLabelText('Time quantum')).toHaveAttribute(
    'aria-invalid',
    'true',
  );
  edit('Scheduling algorithm', 'fcfs');
  run();
  expect(clients).toHaveLength(1);
});

test('runs through the worker in trace mode, displays metrics in input order, and invalidates on edit', async () => {
  render(<CpuScreen />);
  run();
  expect(clients[0].executeCpu).toHaveBeenCalledWith(
    {
      processes: [
        { id: 'P1', arrivalTime: 0, cpuBurst: 5 },
        { id: 'P2', arrivalTime: 1, cpuBurst: 2 },
        { id: 'P3', arrivalTime: 2, cpuBurst: 1 },
      ],
      algorithm: { type: 'fcfs' },
      contextSwitchOverhead: 0,
    },
    { outputMode: 'trace' },
  );
  // Expected engine errors leave the same client available for the next run.
  await act(async () => {});
  clients[0].executeCpu.mockResolvedValue(completed);
  await act(async () => run());
  expect(
    reveal(screen.getByRole('heading', { name: 'Completed-run metrics' })),
  ).toBeVisible();
  expect(screen.getByRole('status', { name: '' })).toHaveTextContent(
    'Simulation complete. Results are available below.',
  );
  const table = screen.getByRole('table');
  expect(
    within(table)
      .getAllByRole('rowheader')
      .map((cell) => cell.textContent),
  ).toEqual(['P1', 'P2', 'P3']);
  expect(within(table).getAllByRole('row')[2]).toHaveTextContent('P27644');
  expect(
    screen.getByRole('img', { name: 'CPU execution timeline' }),
  ).toBeVisible();
  edit('Context-switch overhead', '1');
  expect(screen.queryByRole('table')).not.toBeInTheDocument();
  expect(
    screen.queryByRole('img', { name: 'CPU execution timeline' }),
  ).not.toBeInTheDocument();
});

test('prevents duplicate submissions and ignores success from an older draft revision', async () => {
  const store = createCpuStore();
  const pending = deferred();
  const execute = vi.fn(() => pending.promise);
  const first = store.getState().run(execute);
  await store.getState().run(execute);
  expect(execute).toHaveBeenCalledTimes(1);
  store.getState().edit((draft) => ({ ...draft, overhead: '1' }));
  pending.resolve(completed);
  await first;
  expect(store.getState().completed).toBeUndefined();
  expect(store.getState().draft.overhead).toBe('1');
  expect(store.getState().status).toBe('idle');
  await store.getState().run(async () => completed);
  expect(store.getState().completed?.configuration.contextSwitchOverhead).toBe(
    1,
  );
  store.getState().edit((draft) => ({ ...draft, policy: 'sjf' }));
  expect(store.getState().completed).toBeUndefined();
});

test.each(['engine', 'worker'] as const)(
  'ignores stale %s errors',
  async (kind) => {
    const store = createCpuStore();
    const pending = deferred();
    const running = store.getState().run(() => pending.promise);
    store.getState().edit((draft) => ({ ...draft, quantum: '3' }));
    if (kind === 'worker') pending.reject(new Error('broken'));
    else
      pending.resolve({
        status: 'failed',
        error: { type: 'executionLimitExceeded' },
      });
    await running;
    expect(store.getState().error).toBeUndefined();
  },
);

test('maps Rust field errors and separates engine errors from worker failures', async () => {
  render(<CpuScreen />);
  run();
  await act(async () => {});
  // Expected engine errors do not retire the worker.
  run();
  const client = clients.at(-1)!;
  await act(async () => {});
  client.executeCpu.mockResolvedValue({
    status: 'failed',
    error: {
      type: 'invalidInput',
      errors: [
        { field: '/processes/1/id', code: 'DuplicateIdentifier' },
        { field: '/processes/0/cpuBurst', code: 'MustBePositive' },
        { field: '/contextSwitchOverhead', code: 'ExceedsMaxSafeInteger' },
      ],
    },
  });
  await act(async () => run());
  expect(row(2).getByLabelText('Identifier')).toHaveAccessibleDescription(
    'Use a unique process identifier.',
  );
  expect(row(1).getByLabelText('CPU burst')).toHaveAttribute(
    'aria-invalid',
    'true',
  );
  expect(screen.getByLabelText('Context-switch overhead')).toHaveAttribute(
    'aria-invalid',
    'true',
  );
  client.executeCpu.mockResolvedValue({
    status: 'failed',
    error: { type: 'executionLimitExceeded' },
  });
  await act(async () => run());
  expect(screen.getByRole('alert')).toHaveTextContent('execution budget');
  client.executeCpu.mockRejectedValue(new Error('broken'));
  await act(async () => run());
  expect(screen.getByRole('alert')).toHaveTextContent('Worker failure');
  expect(client.dispose).toHaveBeenCalled();
});

test('Strict Mode owns a lazy worker, disables Run while active and disposes on unmount', async () => {
  const view = render(
    <StrictMode>
      <CpuScreen />
    </StrictMode>,
  );
  run();
  const pending = deferred();
  await act(async () => {});
  clients[0].executeCpu.mockReturnValue(pending.promise);
  run();
  expect(screen.getByRole('button', { name: 'Run simulation' })).toBeDisabled();
  expect(screen.getByRole('status', { name: '' })).toHaveTextContent(
    'Running simulation',
  );
  fireEvent.submit(screen.getByRole('form', { name: 'CPU configuration' }));
  expect(clients[0].executeCpu).toHaveBeenCalledTimes(2);
  const calls = clients[0].dispose.mock.calls.length;
  view.unmount();
  expect(clients[0].dispose).toHaveBeenCalledTimes(calls + 1);
  await act(async () => pending.reject(new Error('disposed')));
});

test('abandoned requests cannot overwrite a later run', async () => {
  const store = createCpuStore();
  const old = deferred();
  const first = store.getState().run(() => old.promise);
  store.getState().abandon();
  await store.getState().run(async () => completed);
  old.resolve({ status: 'failed', error: { type: 'executionLimitExceeded' } });
  await first;
  expect(store.getState().completed?.result.finalTime).toBe(8);
  expect(store.getState().error).toBeUndefined();
});

test('submits an empty workload and displays missing latency values according to engine semantics', async () => {
  render(<CpuScreen />);
  for (let count = 0; count < 3; count++)
    fireEvent.click(screen.getByRole('button', { name: 'Remove process 1' }));
  run();
  await act(async () => {});
  const latency = { mean: null, p50: null, p95: null };
  clients[0].executeCpu.mockResolvedValue({
    status: 'completed',
    result: {
      trace: { events: [], intervals: [] },
      finalTime: 0,
      metrics: [],
      aggregates: {
        completedProcesses: 0,
        totalDuration: 0,
        busyTime: 0,
        idleTime: 0,
        contextSwitchTime: 0,
        contextSwitchCount: 0,
        cpuUtilization: 0,
        throughput: 0,
        waiting: latency,
        turnaround: latency,
        response: latency,
      },
    },
  });
  await act(async () => run());
  expect(clients[0].executeCpu).toHaveBeenLastCalledWith(
    { processes: [], algorithm: { type: 'fcfs' }, contextSwitchOverhead: 0 },
    { outputMode: 'trace' },
  );
  expect(
    reveal(screen.getByText('No processes were submitted.')),
  ).toBeVisible();
  expect(screen.getAllByText('Not available')).toHaveLength(9);
});

test('sends MLFQ queue settings and nullable boost, and maps Rust queue and boost errors', async () => {
  render(<CpuScreen />);
  edit('Scheduling algorithm', 'mlfq');
  run();
  await act(async () => {});
  expect(clients[0].executeCpu).toHaveBeenCalledWith(
    expect.objectContaining({
      algorithm: {
        type: 'mlfq',
        timeQuantums: [2, 4, 8],
        priorityBoostInterval: null,
      },
    }),
    { outputMode: 'trace' },
  );
  clients[0].executeCpu.mockResolvedValue({
    status: 'failed',
    error: {
      type: 'invalidInput',
      errors: [
        { field: '/algorithm/timeQuantums/1', code: 'MustBePositive' },
        { field: '/algorithm/priorityBoostInterval', code: 'MustBePositive' },
      ],
    },
  });
  edit('Queue quantums', '2,0,8');
  edit('Priority-boost interval', '0');
  await act(async () => run());
  for (const label of ['Queue quantums', 'Priority-boost interval']) {
    expect(screen.getByLabelText(label)).toHaveAttribute(
      'aria-invalid',
      'true',
    );
    expect(screen.getByLabelText(label)).toHaveAccessibleDescription(
      expect.stringContaining('greater than zero'),
    );
  }
});

test('retries with a new owned worker after transport failure', async () => {
  render(<CpuScreen />);
  run();
  await act(async () => {});
  clients[0].executeCpu.mockRejectedValue(new Error('transport'));
  await act(async () => run());
  expect(clients[0].dispose).toHaveBeenCalledOnce();
  expect(screen.getByRole('alert')).toHaveTextContent('Worker failure');
  run();
  await act(async () => {});
  expect(clients).toHaveLength(2);
  expect(clients[1].executeCpu).toHaveBeenCalledOnce();
});

test('an older revision cannot restore an invalidated timeline', async () => {
  render(<CpuScreen />);
  run();
  await act(async () => {});
  const pending = deferred();
  clients[0].executeCpu.mockReturnValue(pending.promise);
  run();
  edit('Context-switch overhead', '1');
  await act(async () => pending.resolve(completed));
  expect(
    screen.queryByRole('img', { name: 'CPU execution timeline' }),
  ).not.toBeInTheDocument();
  expect(screen.getByText(/Run a simulation to view execution/)).toBeVisible();
  expect(screen.getByLabelText('Context-switch overhead')).toHaveValue('1');
});

test('event navigation never executes the worker and resets on rerun and edit', async () => {
  render(<CpuScreen />);
  const next = screen.getByRole('button', { name: 'Next event' });
  expect(next).toBeDisabled();
  run();
  await act(async () => {});
  const result = sample().result;
  clients[0].executeCpu.mockResolvedValue({ status: 'completed', result });
  await act(async () => run());
  const before = structuredClone(result);
  const calls = clients[0].executeCpu.mock.calls.length;
  fireEvent.click(next);
  fireEvent.click(next);
  expect(screen.getByLabelText('Inspect trace boundary')).toHaveValue('2');
  expect(screen.getByText('Inspected time: 0 simulated ticks')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Previous event' }));
  edit('Inspect trace boundary', '4');
  fireEvent.click(next);
  expect(clients[0].executeCpu).toHaveBeenCalledTimes(calls);
  expect(result).toEqual(before);
  await act(async () => run());
  expect(screen.getByLabelText('Inspect trace boundary')).toHaveValue('0');
  fireEvent.click(next);
  edit('Context-switch overhead', '2');
  expect(next).toBeDisabled();
  expect(screen.getByText('Initial state', { exact: true })).toBeVisible();
  await act(async () => run());
  expect(screen.getByLabelText('Inspect trace boundary')).toHaveValue('0');
});

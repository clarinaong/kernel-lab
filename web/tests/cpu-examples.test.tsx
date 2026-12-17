import { reveal } from './reveal-details';
import { StrictMode } from 'react';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { CpuScreen } from '../src/cpu/screen';
import { createCpuStore } from '../src/cpu/store';
import { parseDraft } from '../src/cpu/draft';
import {
  cpuExampleConfigurations,
  cpuExamples,
  type CpuExampleId,
} from '../src/cpu/examples';
import type { CpuRunResult, CpuWorkload } from '../src/types/generated/inputs';
import { sample } from './fixtures/cpu-run';

const worker = vi.hoisted(() => ({ execute: vi.fn(), dispose: vi.fn() }));
vi.mock('../src/validation/client', () => ({
  ValidationWorkerClient: class {
    executeCpu = worker.execute;
    dispose = worker.dispose;
  },
}));
beforeEach(() => {
  worker.execute
    .mockReset()
    .mockResolvedValue({ status: 'completed', result: sample().result });
  worker.dispose.mockReset();
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
});
afterEach(() => vi.useRealTimers());
const button = (name: string) => screen.getByRole('button', { name });
const status = () =>
  screen.getByRole('status', { name: 'Example configuration status' });
function choose(id: CpuExampleId) {
  fireEvent.change(screen.getByLabelText('CPU example'), {
    target: { value: id },
  });
}
function load(id: CpuExampleId) {
  choose(id);
  fireEvent.click(button('Apply to inputs'));
  if (vi.isFakeTimers()) act(() => vi.advanceTimersByTime(16));
}
async function run() {
  await act(async () => fireEvent.click(button('Run simulation')));
  if (vi.isFakeTimers()) act(() => vi.advanceTimersByTime(16));
}
function expected(
  algorithm: CpuWorkload['algorithm'],
  rows: number[][],
  overhead = 0,
): CpuWorkload {
  return {
    algorithm,
    contextSwitchOverhead: overhead,
    processes: rows.map(([arrivalTime, cpuBurst], index) => ({
      id: `P${index + 1}`,
      arrivalTime,
      cpuBurst,
    })),
  };
}
const cases: { id: CpuExampleId; input: CpuWorkload }[] = [
  {
    id: 'fcfs-convoy',
    input: expected({ type: 'fcfs' }, [
      [0, 12],
      [0, 1],
      [0, 1],
    ]),
  },
  {
    id: 'srtf-preemption',
    input: expected({ type: 'srtf' }, [
      [0, 8],
      [1, 4],
      [2, 2],
    ]),
  },
  {
    id: 'round-robin-switching',
    input: expected(
      { type: 'roundRobin', timeQuantum: 2 },
      [
        [0, 5],
        [1, 3],
        [2, 1],
      ],
      1,
    ),
  },
  {
    id: 'mlfq-interruption',
    input: expected(
      { type: 'mlfq', timeQuantums: [2, 4], priorityBoostInterval: null },
      [
        [0, 7],
        [3, 1],
      ],
    ),
  },
  {
    id: 'mlfq-boosts',
    input: expected(
      { type: 'mlfq', timeQuantums: [2, 4], priorityBoostInterval: 6 },
      [
        [0, 8],
        [0, 8],
      ],
    ),
  },
];

test.each(cases)(
  '$id loads exact editable inputs without executing; Run sends the generated workload',
  async ({ id, input }) => {
    render(
      <StrictMode>
        <CpuScreen />
      </StrictMode>,
    );
    const original = structuredClone(cpuExampleConfigurations);
    load(id);
    expect(worker.execute).not.toHaveBeenCalled();
    expect(screen.getByRole('heading', { name: 'Ready to run' })).toBeVisible();
    expect(status()).toHaveTextContent(
      `Loaded example: ${cpuExamples.find((example) => example.id === id)!.label}.`,
    );
    expect(screen.getByLabelText('Scheduling algorithm')).toHaveValue(
      input.algorithm.type,
    );
    expect(screen.getByLabelText('Context-switch overhead')).toHaveValue(
      String(input.contextSwitchOverhead),
    );
    expect(
      screen.getAllByRole('group', { name: /^Process \d+$/ }),
    ).toHaveLength(input.processes.length);
    input.processes.forEach((process, index) => {
      const row = within(
        screen.getByRole('group', { name: `Process ${index + 1}` }),
      );
      for (const [label, value] of [
        ['Identifier', process.id],
        ['Arrival time', process.arrivalTime],
        ['CPU burst', process.cpuBurst],
      ]) {
        expect(row.getByLabelText(String(label))).toHaveValue(String(value));
        expect(row.getByLabelText(String(label))).toBeEnabled();
      }
    });
    if (input.algorithm.type === 'roundRobin')
      expect(screen.getByLabelText('Time quantum')).toHaveValue('2');
    if (input.algorithm.type === 'mlfq') {
      expect(screen.getByLabelText('Queue quantums')).toHaveValue('2, 4');
      expect(screen.getByLabelText('Priority-boost interval')).toHaveValue(
        id === 'mlfq-boosts' ? '6' : '',
      );
    }
    // Submission is checked independently of the real-engine browser tests.
    worker.execute.mockReturnValueOnce(new Promise<CpuRunResult>(() => {}));
    await run();
    expect(worker.execute).toHaveBeenCalledExactlyOnceWith(input, {
      outputMode: 'trace',
    });
    expect(status()).not.toHaveTextContent('Modified');
    expect(cpuExampleConfigurations).toEqual(original);
  },
);

test('previewing an example leaves manual inputs and completed results unchanged', async () => {
  render(<CpuScreen />);
  await run();
  choose('mlfq-boosts');
  expect(status()).toHaveTextContent('Using the values in Simulation inputs.');
  expect(screen.getByLabelText('Scheduling algorithm')).toHaveValue('fcfs');
  expect(
    reveal(screen.getByRole('region', { name: 'Completed-run metrics' })),
  ).toBeVisible();
  expect(reveal(screen.getByText(cpuExamples[4].description))).toBeVisible();
  expect(button('Apply to inputs')).toHaveAccessibleDescription(
    /Applies this preset to Simulation inputs and clears previous results/,
  );
  expect(worker.execute).toHaveBeenCalledTimes(1);
});

test('loading cancels playback, clears results and inspection, preserves speed, and never autoplays', async () => {
  vi.useFakeTimers();
  render(<CpuScreen />);
  await run();
  fireEvent.click(button('Next event'));
  fireEvent.change(screen.getByLabelText('Playback speed'), {
    target: { value: '2' },
  });
  fireEvent.click(button('Play'));
  expect(vi.getTimerCount()).toBe(1);
  load('srtf-preemption');
  expect(vi.getTimerCount()).toBe(0);
  expect(button('Play')).toBeDisabled();
  expect(screen.getByText('Initial state', { exact: true })).toBeVisible();
  expect(
    screen.queryByRole('region', { name: 'Completed-run metrics' }),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByLabelText('Inspect trace boundary'),
  ).not.toBeInTheDocument();
  expect(worker.execute).toHaveBeenCalledTimes(1);
  await run();
  expect(screen.getByLabelText('Inspect trace boundary')).toHaveValue('0');
  expect(screen.getByLabelText('Playback speed')).toHaveValue('2');
  expect(vi.getTimerCount()).toBe(0);
});

test.each([
  'Scheduling algorithm',
  'Context-switch overhead',
  'Queue quantums',
  'Priority-boost interval',
  'Identifier',
  'Arrival time',
  'CPU burst',
  'Add process',
  'Remove process 1',
])(
  'editing %s marks the loaded configuration modified and reload restores it',
  (label) => {
    render(<CpuScreen />);
    load('mlfq-boosts');
    if (label === 'Add process' || label === 'Remove process 1')
      fireEvent.click(button(label));
    else {
      const field = ['Identifier', 'Arrival time', 'CPU burst'].includes(label)
        ? within(
            screen.getByRole('group', { name: 'Process 1' }),
          ).getByLabelText(label)
        : screen.getByLabelText(label);
      fireEvent.change(field, {
        target: { value: label === 'Scheduling algorithm' ? 'sjf' : '9' },
      });
    }
    expect(status()).toHaveTextContent(
      'Modified from example: MLFQ priority boosts.',
    );
    choose('fcfs-convoy');
    expect(status()).toHaveTextContent(
      'Modified from example: MLFQ priority boosts.',
    );
    load('mlfq-boosts');
    expect(status()).toHaveTextContent(
      /^Loaded example: MLFQ priority boosts\.$/,
    );
    expect(screen.getByLabelText('Scheduling algorithm')).toHaveValue('mlfq');
    expect(screen.getByLabelText('Priority-boost interval')).toHaveValue('6');
    expect(worker.execute).not.toHaveBeenCalled();
  },
);

test('Round Robin quantum remains editable, and reload clears input errors', async () => {
  render(<CpuScreen />);
  load('round-robin-switching');
  fireEvent.change(screen.getByLabelText('Time quantum'), {
    target: { value: 'bad' },
  });
  expect(status()).toHaveTextContent('Modified from example');
  await run();
  expect(screen.getByRole('alert')).toBeVisible();
  load('round-robin-switching');
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  expect(screen.getByLabelText('Time quantum')).toHaveValue('2');
  expect(worker.execute).not.toHaveBeenCalled();
});

test.each(['completed', 'failed', 'rejected'] as const)(
  'loading isolates a new run from a stale %s response',
  async (outcome) => {
    const store = createCpuStore();
    let resolve!: (outcome: CpuRunResult) => void;
    let reject!: (error: Error) => void;
    const old = store.getState().run(
      () =>
        new Promise((yes, no) => {
          resolve = yes;
          reject = no;
        }),
    );
    store.getState().loadExample('srtf-preemption');
    expect(store.getState().status).toBe('idle');
    expect(store.getState().completed).toBeUndefined();
    let finish!: (outcome: CpuRunResult) => void;
    const fresh = store.getState().run(
      () =>
        new Promise((yes) => {
          finish = yes;
        }),
    );
    if (outcome === 'rejected') reject(new Error('old transport failure'));
    else
      resolve(
        outcome === 'completed'
          ? { status: 'completed', result: sample().result }
          : {
              status: 'failed',
              error: {
                type: 'unsupportedAlgorithm',
                algorithm: { type: 'fcfs' },
              },
            },
      );
    await old;
    expect(store.getState().status).toBe('running');
    expect(store.getState().completed).toBeUndefined();
    expect(store.getState().error).toBeUndefined();
    finish({ status: 'completed', result: sample().result });
    await fresh;
    expect(store.getState().completed?.configuration).toEqual(
      cpuExampleConfigurations['srtf-preemption'],
    );
  },
);

test('loading during a pending UI request enables Run and ignores the replaced result', async () => {
  let resolve!: (result: CpuRunResult) => void;
  worker.execute.mockReturnValue(
    new Promise<CpuRunResult>((yes) => {
      resolve = yes;
    }),
  );
  render(<CpuScreen />);
  fireEvent.click(button('Run simulation'));
  expect(button('Run simulation')).toBeDisabled();
  load('fcfs-convoy');
  expect(button('Run simulation')).toBeEnabled();
  await act(async () =>
    resolve({ status: 'completed', result: sample().result }),
  );
  expect(
    screen.queryByRole('region', { name: 'Completed-run metrics' }),
  ).not.toBeInTheDocument();
  expect(status()).toHaveTextContent('Loaded example: FCFS convoy effect.');
});

test('example conversion round-trips exact generated workloads with new row identities', () => {
  const store = createCpuStore();
  for (const { id, input } of cases) {
    store.getState().loadExample(id);
    expect(parseDraft(store.getState().draft)).toEqual({ input });
    const keys = store.getState().draft.processes.map((process) => process.key);
    store.getState().loadExample(id);
    expect(
      store.getState().draft.processes.map((process) => process.key),
    ).not.toEqual(keys);
  }
});

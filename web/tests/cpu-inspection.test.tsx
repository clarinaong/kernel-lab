import { fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, expect, test, vi } from 'vitest';
import { CpuInspectionPanel } from '../src/cpu/inspection';
import { inspectionState } from '../src/cpu/inspection-state';
import type {
  CpuInspection,
  CpuProcessState,
} from '../src/types/generated/inputs';
import type { CompletedRun } from '../src/cpu/store';
import { TIMELINE_RENDER_LIMIT } from '../src/cpu/timeline-data';

const process = (
  processIndex: number,
  state: CpuProcessState['state'],
  remainingTime: number,
): CpuProcessState => ({
  processIndex,
  state,
  remainingTime,
  queueLevel: null,
  remainingBudget: null,
});
function sample(): CompletedRun {
  const history: CpuInspection = {
    initial: {
      cpu: { type: 'idle' },
      readyQueues: [[]],
      processes: [
        process(0, 'notArrived', 5),
        process(1, 'notArrived', 2),
        process(2, 'notArrived', 1),
      ],
    },
    changes: [
      {
        cpu: { type: 'idle' },
        processes: [process(0, 'ready', 5)],
        readyQueueChanges: [
          { queueLevel: 0, start: 0, deleteCount: 0, insert: [0] },
        ],
      },
      {
        cpu: { type: 'running', processIndex: 0 },
        processes: [process(0, 'running', 5)],
        readyQueueChanges: [
          { queueLevel: 0, start: 0, deleteCount: 1, insert: [] },
        ],
      },
      {
        cpu: { type: 'running', processIndex: 0 },
        processes: [process(0, 'running', 4), process(1, 'ready', 2)],
        readyQueueChanges: [
          { queueLevel: 0, start: 0, deleteCount: 0, insert: [1] },
        ],
      },
      {
        cpu: { type: 'running', processIndex: 0 },
        processes: [process(0, 'running', 3), process(2, 'ready', 1)],
        readyQueueChanges: [
          { queueLevel: 0, start: 1, deleteCount: 0, insert: [2] },
        ],
      },
      {
        cpu: { type: 'idle' },
        processes: [process(0, 'completed', 0)],
        readyQueueChanges: [],
      },
    ],
  };
  return {
    configuration: {
      algorithm: { type: 'fcfs' },
      contextSwitchOverhead: 0,
      processes: [
        { id: 'P1', arrivalTime: 0, cpuBurst: 5 },
        { id: 'P2', arrivalTime: 1, cpuBurst: 2 },
        { id: 'P3', arrivalTime: 2, cpuBurst: 1 },
      ],
    },
    result: {
      trace: {
        events: [
          { type: 'arrival', processId: 'P1', time: 0 },
          { type: 'dispatch', processId: 'P1', time: 0 },
          { type: 'arrival', processId: 'P2', time: 1 },
          { type: 'arrival', processId: 'P3', time: 2 },
          { type: 'completion', processId: 'P1', time: 5 },
        ],
        intervals: [],
        inspection: history,
      },
      finalTime: 8,
      metrics: [],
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
}
function select(boundary: string) {
  fireEvent.change(screen.getByLabelText('Inspect trace boundary'), {
    target: { value: boundary },
  });
}
beforeEach(() =>
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  ),
);

test('defaults to pre-arrival state and distinguishes successive events at the same timestamp', () => {
  render(<CpuInspectionPanel run={sample()} />);
  expect(screen.getByLabelText('Inspect trace boundary')).toHaveValue('0');
  expect(screen.getAllByRole('option')).toHaveLength(6);
  const table = screen.getByRole('table');
  expect(within(table).getAllByText('Not arrived')).toHaveLength(3);
  expect(screen.getByText('CPU idle · no running process')).toBeVisible();
  select('1');
  expect(within(table).getAllByRole('row')[1]).toHaveTextContent('Ready5');
  expect(
    screen.getByRole('list', { name: 'Ready queue 0 in dispatch order' }),
  ).toHaveTextContent('1 · P1');
  select('2');
  expect(
    screen.getByText('Event 1 · 0 simulated ticks · Dispatch · P1'),
  ).toBeVisible();
  expect(within(table).getAllByRole('row')[1]).toHaveTextContent('Running5');
});

test('applies only explicit replacements and ordered splices without changing the run or history', () => {
  const value = sample();
  const before = structuredClone(value);
  const history = value.result.trace!.inspection!;
  expect(inspectionState(history, 4).readyQueues).toEqual([[1, 2]]);
  render(<CpuInspectionPanel run={value} />);
  select('4');
  expect(
    screen.getByRole('list', { name: 'Ready queue 0 in dispatch order' })
      .textContent,
  ).toBe('2 · P23 · P3');
  expect(
    within(screen.getByRole('table'))
      .getAllByRole('rowheader')
      .map((cell) => cell.textContent),
  ).toEqual(['1 · P1', '2 · P2', '3 · P3']);
  select('5');
  expect(
    screen.getByRole('heading', { name: 'Completed processes' }).parentElement,
  ).toHaveTextContent('1 · P1');
  expect(value).toEqual(before);
});

test('renders Rust context-switch state and MLFQ metadata without inventing a running process', () => {
  const value = sample();
  value.configuration.algorithm = { type: 'mlfq', timeQuantums: [2, 4] };
  const history = value.result.trace!.inspection!;
  history.initial.readyQueues = [[], []];
  history.changes[0] = {
    cpu: { type: 'contextSwitch' },
    processes: [
      { ...process(0, 'ready', 4), queueLevel: 1, remainingBudget: 3 },
    ],
    readyQueueChanges: [
      { queueLevel: 1, start: 0, deleteCount: 0, insert: [0] },
    ],
  };
  render(<CpuInspectionPanel run={value} />);
  select('1');
  expect(
    screen.getByText('Context switching · no running process'),
  ).toBeVisible();
  expect(
    screen.getByRole('heading', { name: 'Ready queue 0 (highest priority)' }),
  ).toBeVisible();
  expect(
    screen.getByRole('list', { name: 'Ready queue 1 in dispatch order' }),
  ).toHaveTextContent('1 · P1');
  expect(
    within(screen.getByRole('table')).getAllByRole('row')[1],
  ).toHaveTextContent('Ready413');
});

test('distinguishes missing history, malformed history, summary results, and empty workloads', () => {
  const value = sample();
  value.result.trace!.inspection = null;
  const { rerender } = render(<CpuInspectionPanel run={value} />);
  expect(
    screen.getByRole('heading', { name: 'CPU inspection unavailable' }),
  ).toBeVisible();
  value.result.trace = null;
  rerender(<CpuInspectionPanel run={{ ...value }} />);
  expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
  const empty = sample();
  empty.configuration.processes = [];
  empty.result.trace = {
    events: [],
    intervals: [],
    inspection: {
      initial: { cpu: { type: 'idle' }, readyQueues: [[]], processes: [] },
      changes: [],
    },
  };
  rerender(<CpuInspectionPanel run={empty} />);
  expect(screen.getByText('The workload contains no processes.')).toBeVisible();
  expect(screen.getAllByRole('option')).toHaveLength(1);
  empty.result.trace.inspection!.changes = [
    sample().result.trace!.inspection!.changes[0],
  ];
  rerender(<CpuInspectionPanel run={{ ...empty }} />);
  expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
});

test('keeps native selector choices bounded by Learn rendering limits', () => {
  const value = sample();
  value.result.trace!.events = Array.from(
    { length: TIMELINE_RENDER_LIMIT + 1 },
    () => ({ type: 'contextSwitchEnd', time: 0 }),
  );
  value.result.trace!.inspection!.changes = Array.from(
    { length: TIMELINE_RENDER_LIMIT + 1 },
    () => ({ cpu: { type: 'idle' }, processes: [], readyQueueChanges: [] }),
  );
  render(<CpuInspectionPanel run={value} />);
  expect(
    screen.getByRole('heading', {
      name: 'Inspection rendering limit exceeded',
    }),
  ).toBeVisible();
  expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
});

test('a new successful run resets selection even when the panel stays mounted', () => {
  const { rerender } = render(<CpuInspectionPanel run={sample()} />);
  select('3');
  expect(screen.getByLabelText('Inspect trace boundary')).toHaveValue('3');
  rerender(<CpuInspectionPanel run={sample()} />);
  expect(screen.getByLabelText('Inspect trace boundary')).toHaveValue('0');
  expect(screen.getByText('CPU idle · no running process')).toBeVisible();
});

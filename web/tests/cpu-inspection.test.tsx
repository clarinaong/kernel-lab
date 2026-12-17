import { fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, expect, test, vi } from 'vitest';
import { CpuInspectionPanel as InspectionPanel } from '../src/cpu/inspection';
import { inspectionState } from '../src/cpu/inspection-state';
import { createCpuStore, type CompletedRun } from '../src/cpu/store';
import { useMemo } from 'react';
import { useStore } from 'zustand';
import { CpuEventControls } from '../src/cpu/event-controls';
import { processState as process, sample } from './fixtures/cpu-run';
import { TIMELINE_RENDER_LIMIT } from '../src/cpu/timeline-data';

function CpuInspectionPanel({ run }: { run: CompletedRun }) {
  const store = useMemo(() => {
    const store = createCpuStore();
    store.setState({ completed: run });
    return store;
  }, [run]);
  const state = useStore(store);
  return (
    <>
      <CpuEventControls
        run={run}
        boundary={state.boundary}
        step={state.step}
        playing={state.playing}
        speed={state.speed}
        setSpeed={state.setSpeed}
        play={state.play}
        pause={state.pause}
        reset={state.reset}
        announcement={state.announcement}
      />
      <InspectionPanel
        run={run}
        boundary={state.boundary}
        onBoundaryChange={state.selectBoundary}
      />
    </>
  );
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
  expect(
    within(screen.getByLabelText('Inspect trace boundary')).getAllByRole(
      'option',
    ),
  ).toHaveLength(6);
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
    screen.getByText('Event 2 · 0 simulated ticks · Dispatch · P1'),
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
  expect(
    screen.queryByRole('combobox', { name: 'Inspect trace boundary' }),
  ).not.toBeInTheDocument();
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
  fireEvent.click(screen.getByText('Process state details'));
  expect(screen.getByText('The workload contains no processes.')).toBeVisible();
  expect(
    within(screen.getByLabelText('Inspect trace boundary')).getAllByRole(
      'option',
    ),
  ).toHaveLength(1);
  empty.result.trace.inspection!.changes = [
    sample().result.trace!.inspection!.changes[0],
  ];
  rerender(<CpuInspectionPanel run={{ ...empty }} />);
  expect(
    screen.queryByRole('combobox', { name: 'Inspect trace boundary' }),
  ).not.toBeInTheDocument();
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
  expect(
    screen.queryByRole('combobox', { name: 'Inspect trace boundary' }),
  ).not.toBeInTheDocument();
});

test('a new successful run resets selection even when the panel stays mounted', () => {
  const { rerender } = render(<CpuInspectionPanel run={sample()} />);
  select('3');
  expect(screen.getByLabelText('Inspect trace boundary')).toHaveValue('3');
  rerender(<CpuInspectionPanel run={sample()} />);
  expect(screen.getByLabelText('Inspect trace boundary')).toHaveValue('0');
  expect(screen.getByText('CPU idle · no running process')).toBeVisible();
});

test('steps every event forward and backward with shared selection and concise announcements', () => {
  const run = sample();
  const before = structuredClone(run);
  render(<CpuInspectionPanel run={run} />);
  const next = screen.getByRole('button', { name: 'Next event' });
  const previous = screen.getByRole('button', { name: 'Previous event' });
  const announcement = screen.getByRole('status', {
    name: 'Event navigation announcement',
  });
  expect(previous).toBeDisabled();
  expect(next).toBeEnabled();
  expect(announcement).toBeEmptyDOMElement();
  for (let boundary = 1; boundary <= 5; boundary++) {
    fireEvent.click(next);
    expect(screen.getByLabelText('Inspect trace boundary')).toHaveValue(
      String(boundary),
    );
    expect(screen.getByText(`Event ${boundary} of 5`)).toBeVisible();
    expect(announcement).toHaveTextContent(`Event ${boundary} of 5`);
  }
  expect(next).toBeDisabled();
  expect(
    within(screen.getByRole('table')).getAllByRole('row')[1],
  ).toHaveTextContent('Completed0');
  for (let boundary = 4; boundary >= 0; boundary--) {
    fireEvent.click(previous);
    expect(screen.getByLabelText('Inspect trace boundary')).toHaveValue(
      String(boundary),
    );
    if (boundary === 4) {
      expect(
        screen.getByRole('list', { name: 'Ready queue 0 in dispatch order' }),
      ).toHaveTextContent('2 · P23 · P3');
      expect(
        within(screen.getByRole('table')).getAllByRole('row')[1],
      ).toHaveTextContent('Running3');
    }
  }
  expect(previous).toBeDisabled();
  expect(announcement).toHaveTextContent('Initial state');
  expect(
    within(screen.getByRole('table')).getAllByText('Not arrived'),
  ).toHaveLength(3);
  select('1');
  fireEvent.click(next);
  expect(screen.getByLabelText('Inspect trace boundary')).toHaveValue('2');
  expect(announcement).toHaveTextContent(
    'Event 2 of 5 · 0 simulated ticks · Dispatch · P1',
  );
  fireEvent.click(previous);
  expect(screen.getByLabelText('Inspect trace boundary')).toHaveValue('1');
  expect(
    within(screen.getByRole('table')).getAllByRole('row')[1],
  ).toHaveTextContent('Ready5');
  expect(run).toEqual(before);
});

test.each(['missing', 'empty', 'limited'] as const)(
  'disables navigation for %s inspection traces',
  (kind) => {
    const run = sample();
    if (kind === 'missing') run.result.trace = null;
    if (kind === 'empty') {
      run.result.trace!.events = [];
      run.result.trace!.inspection!.changes = [];
    }
    if (kind === 'limited')
      run.result.trace!.intervals = Array.from(
        { length: TIMELINE_RENDER_LIMIT + 1 },
        () => ({ type: 'idle', start: 0, end: 1 }),
      );
    render(<CpuInspectionPanel run={run} />);
    expect(screen.getByRole('button', { name: 'Next event' })).toBeDisabled();
    expect(
      screen.getByRole('button', { name: 'Previous event' }),
    ).toBeDisabled();
    expect(screen.getByText('Initial state', { exact: true })).toBeVisible();
    if (kind === 'empty')
      expect(screen.getByText('This trace contains no events.')).toBeVisible();
  },
);

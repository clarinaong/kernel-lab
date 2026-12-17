import { fireEvent, render, screen } from '@testing-library/react';
import { expect, test } from 'vitest';
import { CpuExplanations } from '../src/cpu/explanations';
import type {
  CpuEvent,
  CpuProcessState,
  SchedulingAlgorithm,
} from '../src/types/generated/inputs';
import { processState, sample } from './fixtures/cpu-run';

function recorded(
  event: CpuEvent,
  algorithm: SchedulingAlgorithm = { type: 'fcfs' },
  previous: CpuEvent[] = [],
  process?: CpuProcessState,
) {
  const run = sample();
  run.configuration.algorithm = algorithm;
  run.result.trace!.events = [...previous, event];
  run.result.trace!.inspection!.changes = [...previous, event].map(() => ({
    cpu: { type: 'idle' },
    processes: [],
    readyQueueChanges: [],
  }));
  if (process)
    run.result.trace!.inspection!.changes.at(-1)!.processes = [process];
  return run;
}
function explain(
  event: CpuEvent,
  algorithm?: SchedulingAlgorithm,
  previous?: CpuEvent[],
  process?: CpuProcessState,
) {
  const run = recorded(event, algorithm, previous, process);
  render(
    <CpuExplanations run={run} boundary={run.result.trace!.events.length} />,
  );
  return screen.getByRole('region', { name: 'Scheduling explanations' });
}

test.each([
  [{ type: 'fcfs' }, /arrival order.*input order.*without preemption/],
  [
    { type: 'sjf' },
    /shortest CPU burst among processes that have arrived.*without preemption/,
  ],
  [
    { type: 'srtf' },
    /strictly shorter.*Equal remaining work does not cause preemption/,
  ],
  [
    { type: 'roundRobin', timeQuantum: 3 },
    /FIFO order with a quantum of 3 ticks/,
  ],
  [
    { type: 'mlfq', timeQuantums: [2, 4], priorityBoostInterval: 6 },
    /highest-priority ready queue.*0: 2 ticks; 1: 4 ticks.*Every 6 ticks/,
  ],
] satisfies [SchedulingAlgorithm, RegExp][])(
  'explains configured policy %j',
  (algorithm, expected) => {
    const run = sample();
    run.configuration.algorithm = algorithm;
    render(<CpuExplanations run={run} boundary={0} />);
    fireEvent.click(screen.getByText('Algorithm rules', { exact: true }));
    expect(screen.getByRole('region')).toHaveTextContent(expected);
    expect(
      screen.getByText(/Real operating systems may use different/),
    ).toBeVisible();
  },
);

test('initial and empty states, disabled boosts, and unavailable history are explicit', () => {
  const run = sample();
  run.configuration.algorithm = {
    type: 'mlfq',
    timeQuantums: [2, 4],
    priorityBoostInterval: null,
  };
  const { rerender } = render(<CpuExplanations run={run} boundary={0} />);
  expect(
    screen.getByText(/No trace events have been applied yet/),
  ).toBeVisible();
  fireEvent.click(screen.getByText('Algorithm rules', { exact: true }));
  expect(screen.getByText(/Periodic boosts are disabled/)).toBeVisible();
  run.configuration.processes = [];
  rerender(<CpuExplanations run={run} boundary={0} />);
  expect(
    screen.getByText(/no CPU execution or scheduling event to inspect/),
  ).toBeVisible();
  run.configuration.processes = sample().configuration.processes;
  run.result.trace = null;
  rerender(<CpuExplanations run={run} boundary={0} />);
  expect(
    screen.getByText(/require a complete, displayable inspection trace/),
  ).toBeVisible();
});

test('arrival and first dispatch remain distinct at the same timestamp and use projected values', () => {
  const run = sample();
  const before = structuredClone(run);
  const { rerender } = render(<CpuExplanations run={run} boundary={1} />);
  expect(
    screen.getByText(/P1 arrives and joins the ready queue.*5 ticks/),
  ).toBeVisible();
  expect(
    screen.queryByText(/starts CPU execution for the first time/),
  ).not.toBeInTheDocument();
  rerender(<CpuExplanations run={run} boundary={2} />);
  expect(
    screen.getByText(/P1 starts CPU execution for the first time.*5 ticks/),
  ).toBeVisible();
  rerender(<CpuExplanations run={run} boundary={5} />);
  expect(screen.getByText(/P1 completes its CPU burst/)).toBeVisible();
  expect(run).toEqual(before);
});

test('prior recorded dispatch distinguishes resumption from first execution', () => {
  expect(
    explain(
      { type: 'dispatch', processId: 'P1', time: 4 },
      { type: 'srtf' },
      [{ type: 'dispatch', processId: 'P1', time: 0 }],
      processState(0, 'running', 4),
    ),
  ).toHaveTextContent('P1 resumes CPU execution. It has 4 ticks remaining.');
});

test('equal remaining SRTF arrivals do not claim preemption or infer the next winner', () => {
  const region = explain(
    { type: 'arrival', processId: 'P2', time: 1 },
    { type: 'srtf' },
    [{ type: 'dispatch', processId: 'P1', time: 0 }],
    processState(1, 'ready', 4),
  );
  expect(region).toHaveTextContent(
    'P2 arrives and joins the ready queue. It has 4 ticks',
  );
  expect(region).not.toHaveTextContent('is preempted');
  expect(region).toHaveTextContent(
    'Equal remaining work does not cause preemption.',
  );
});

test('SRTF preemption describes the outgoing process without inventing an incoming winner', () => {
  const region = explain(
    { type: 'preemption', processId: 'P1', time: 1, remainingTime: 4 },
    { type: 'srtf' },
  );
  expect(region).toHaveTextContent('P1 is preempted with 4 ticks remaining');
  expect(region).not.toHaveTextContent('P2');
});

test('Round Robin boundary arrivals stay separate from expiration and FIFO requeueing', () => {
  const algorithm: SchedulingAlgorithm = { type: 'roundRobin', timeQuantum: 2 };
  const run = recorded(
    { type: 'quantumExpiration', processId: 'P1', time: 2, remainingTime: 3 },
    algorithm,
    [{ type: 'arrival', processId: 'P2', time: 2 }],
  );
  const { rerender } = render(<CpuExplanations run={run} boundary={1} />);
  expect(screen.getByText(/P2 arrives/)).toBeVisible();
  expect(screen.queryByText(/P1 exhausts/)).not.toBeInTheDocument();
  rerender(<CpuExplanations run={run} boundary={2} />);
  expect(
    screen.getByText(
      /P1 exhausts its quantum of 2 ticks with 3 ticks remaining.*Same-time arrivals are processed before this expiration/,
    ),
  ).toBeVisible();
});

const mlfq: SchedulingAlgorithm = {
  type: 'mlfq',
  timeQuantums: [2, 4],
  priorityBoostInterval: 6,
};
test('MLFQ exhaustion uses current budget and does not apply a future demotion', () => {
  expect(
    explain(
      { type: 'quantumExpiration', processId: 'P1', time: 2, remainingTime: 6 },
      mlfq,
      [],
      { ...processState(0, 'ready', 6), queueLevel: 0, remainingBudget: 0 },
    ),
  ).toHaveTextContent(
    'recorded queue is 0 and its budget is 0 ticks at this event',
  );
});
test('MLFQ demotion and dispatch metadata use explicit queue and budget fields', () => {
  const run = recorded(
    {
      type: 'queueLevelChange',
      processId: 'P1',
      time: 2,
      fromQueue: 0,
      toQueue: 1,
      remainingBudget: 4,
    },
    mlfq,
  );
  const { rerender } = render(<CpuExplanations run={run} boundary={1} />);
  expect(
    screen.getByText(/P1 is demoted from queue 0 to queue 1.*4 ticks/),
  ).toBeVisible();
  run.result.trace!.events[0] = {
    type: 'queueDispatch',
    processId: 'P1',
    time: 2,
    queueLevel: 1,
    remainingBudget: 3,
  };
  rerender(<CpuExplanations run={run} boundary={1} />);
  expect(
    screen.getByText(/P1 is executing from MLFQ queue 1 with 3 ticks/),
  ).toBeVisible();
});
test('MLFQ arrival preemption preserves budget and boosts reset it in recorded order', () => {
  const event: CpuEvent = {
    type: 'priorityPreemption',
    processId: 'P1',
    time: 6,
    remainingTime: 4,
    queueLevel: 1,
    remainingBudget: 2,
  };
  const run = recorded(event, mlfq);
  const { rerender } = render(<CpuExplanations run={run} boundary={1} />);
  expect(
    screen.getByText(
      /Higher-priority ready work preempts P1.*2 ticks of preserved budget/,
    ),
  ).toBeVisible();
  const boost: CpuEvent = {
    type: 'priorityBoost',
    time: 6,
    queueOrder: ['P2', 'P1'],
    remainingBudget: 2,
  };
  const boosted = recorded({ ...event, queueLevel: 0 }, mlfq, [boost]);
  rerender(<CpuExplanations run={boosted} boundary={1} />);
  expect(
    screen.getByText(/in this order: P2, P1.*2 ticks of budget/),
  ).toBeVisible();
  expect(screen.queryByText(/is rescheduled/)).not.toBeInTheDocument();
  rerender(<CpuExplanations run={boosted} boundary={2} />);
  expect(
    screen.getByText(
      /After the recorded boost, P1 is rescheduled.*queue 0.*reset budget/,
    ),
  ).toBeVisible();
});

test('context switching consumes overhead without reserving a winner or applying the following dispatch', () => {
  const run = recorded({
    type: 'contextSwitchStart',
    fromProcessId: 'P1',
    time: 5,
  });
  run.configuration.contextSwitchOverhead = 2;
  const { rerender } = render(<CpuExplanations run={run} boundary={1} />);
  expect(
    screen.getByText(
      /after P1.*2 ticks.*without executing a process.*not been selected yet/,
    ),
  ).toBeVisible();
  run.result.trace!.events[0] = { type: 'contextSwitchEnd', time: 7 };
  rerender(<CpuExplanations run={run} boundary={1} />);
  expect(
    screen.getByText(/switch completes.*No process is executing at this event/),
  ).toBeVisible();
});

test('idle intervals are described only after their recorded end is reached', () => {
  const run = recorded({ type: 'arrival', processId: 'P1', time: 2 });
  run.result.trace!.intervals = [{ type: 'idle', start: 0, end: 2 }];
  const { rerender } = render(<CpuExplanations run={run} boundary={0} />);
  expect(screen.queryByText(/CPU was idle during/)).not.toBeInTheDocument();
  rerender(<CpuExplanations run={run} boundary={1} />);
  expect(
    screen.getByText(/CPU was idle during \[0, 2\) simulated ticks/),
  ).toBeVisible();
});

test('special-character identifiers render as text and explanations are not live regions', () => {
  const id = '<img src=x onerror=alert(1)> & "P1"';
  const run = recorded({ type: 'arrival', processId: id, time: 0 });
  run.configuration.processes[0].id = id;
  const { container } = render(<CpuExplanations run={run} boundary={1} />);
  expect(screen.getByText(new RegExp('arrives and joins'))).toHaveTextContent(
    id,
  );
  expect(container.querySelector('img')).toBeNull();
  expect(container.querySelector('[aria-live], [role="status"]')).toBeNull();
});

test.each([
  { type: 'fcfs' },
  { type: 'sjf' },
  { type: 'srtf' },
  { type: 'roundRobin', timeQuantum: 2 },
  { type: 'mlfq', timeQuantums: [2, 4] },
] satisfies SchedulingAlgorithm[])(
  'dispatch descriptions follow recorded decisions for %j',
  (algorithm) => {
    expect(
      explain(
        { type: 'dispatch', processId: 'P1', time: 0 },
        algorithm,
        [],
        processState(0, 'running', 5),
      ),
    ).toHaveTextContent(
      'P1 starts CPU execution for the first time. It has 5 ticks remaining.',
    );
  },
);

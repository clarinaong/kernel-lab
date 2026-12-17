import { fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, expect, test, vi } from 'vitest';
import { CpuTimeline } from '../src/cpu/timeline';
import {
  intervalLabel,
  processIdentities,
  timelineGeometry,
  TIMELINE_RENDER_LIMIT,
} from '../src/cpu/timeline-data';
import type { CompletedRun } from '../src/cpu/store';
import type { CpuInterval, CpuWorkload } from '../src/types/generated/inputs';

const processes: CpuWorkload['processes'] = [
  { id: 'P1', arrivalTime: 0, cpuBurst: 5 },
  { id: 'P2', arrivalTime: 1, cpuBurst: 2 },
  { id: 'P3', arrivalTime: 2, cpuBurst: 1 },
];
const sample: CpuInterval[] = [
  { type: 'execution', processId: 'P1', start: 0, end: 5 },
  { type: 'execution', processId: 'P2', start: 5, end: 7 },
  { type: 'execution', processId: 'P3', start: 7, end: 8 },
];
function run(
  intervals: CpuInterval[] = sample,
  finalTime = intervals.at(-1)?.end ?? 0,
): CompletedRun {
  return {
    configuration: {
      processes,
      algorithm: { type: 'fcfs' },
      contextSwitchOverhead: 0,
    },
    result: {
      finalTime,
      trace: { events: [], intervals },
      metrics: [],
      aggregates: {
        completedProcesses: 0,
        totalDuration: finalTime,
        busyTime: 0,
        idleTime: 0,
        contextSwitchTime: 0,
        contextSwitchCount: 0,
        cpuUtilization: 0,
        throughput: 0,
        waiting: { mean: null, p50: null, p95: null },
        turnaround: { mean: null, p50: null, p95: null },
        response: { mean: null, p50: null, p95: null },
      },
    },
  };
}
async function disclose() {
  fireEvent.click(screen.getByText('View timeline data'));
  return screen.findByRole('table');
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

test('maps the Rust FCFS sample proportionally without changing intervals or order', () => {
  const geometry = timelineGeometry(sample, 8);
  expect(geometry.segments.map((segment) => segment.interval)).toEqual(sample);
  expect(geometry.segments.map((segment) => segment.index)).toEqual([0, 1, 2]);
  const [first, second, third] = geometry.segments;
  expect(first.width / second.width).toBeCloseTo(5 / 2);
  expect(second.width / third.width).toBeCloseTo(2);
  expect(first.x + first.width).toBeCloseTo(second.x);
  expect(second.x + second.width).toBeCloseTo(third.x);
  expect(geometry.ticks.map((tick) => tick.time)).toEqual([0, 2, 4, 6, 8]);
});

test('provides an accessible chart, compact legend, and exact half-open interval data', async () => {
  const { container } = render(<CpuTimeline run={run()} />);
  const chart = screen.getByRole('img', { name: 'CPU execution timeline' });
  expect(chart).toHaveAccessibleDescription(
    expect.stringContaining('half-open interval'),
  );
  expect(screen.getByLabelText('Timeline legend')).toHaveTextContent('1 · P1');
  expect(screen.getByText('Time (simulated ticks)')).toBeInTheDocument();
  expect(container.querySelectorAll('svg [tabindex]')).toHaveLength(0);
  expect(screen.queryByRole('table')).not.toBeInTheDocument();
  const table = await disclose();
  expect(within(table).getAllByRole('row')).toHaveLength(4);
  expect(
    within(table)
      .getAllByRole('rowheader')
      .map((cell) => cell.textContent),
  ).toEqual(['1', '2', '3']);
  expect(
    within(table)
      .getAllByRole('row')
      .slice(1)
      .map((row) =>
        within(row)
          .getAllByRole('cell')
          .map((cell) => cell.textContent),
      ),
  ).toEqual([
    ['Execution', 'P1', '0', '5', '5'],
    ['Execution', 'P2', '5', '7', '2'],
    ['Execution', 'P3', '7', '8', '1'],
  ]);
});

test('uses Rust idle and context-switch intervals, distinguished by patterns and text', async () => {
  const intervals: CpuInterval[] = [
    { type: 'idle', start: 0, end: 2 },
    { type: 'execution', processId: 'P1', start: 2, end: 5 },
    { type: 'contextSwitch', start: 5, end: 7 },
    { type: 'execution', processId: 'P2', start: 7, end: 9 },
  ];
  const { container } = render(<CpuTimeline run={run(intervals)} />);
  expect(intervals.map(intervalLabel)).toEqual([
    'Idle',
    'Execution',
    'Context switch',
    'Execution',
  ]);
  const segments = container.querySelectorAll('svg > g > rect');
  expect(segments).toHaveLength(4);
  expect(segments[0].getAttribute('fill')).toContain('idle');
  expect(segments[2].getAttribute('fill')).toContain('switch');
  expect(segments[2]).toHaveAttribute('stroke-dasharray');
  expect(
    within(await disclose())
      .getAllByRole('row')
      .slice(1)
      .map((row) => row.textContent),
  ).toEqual([
    '1IdleNot applicable022',
    '2ExecutionP1253',
    '3Context switchNot applicable572',
    '4ExecutionP2792',
  ]);
});

test.each([
  [
    'preemption',
    [
      { type: 'execution', processId: 'P1', start: 0, end: 1 },
      { type: 'execution', processId: 'P2', start: 1, end: 3 },
      { type: 'execution', processId: 'P1', start: 3, end: 7 },
    ],
  ],
  [
    'consecutive Round Robin slices',
    [
      { type: 'execution', processId: 'P1', start: 0, end: 2 },
      { type: 'execution', processId: 'P1', start: 2, end: 4 },
      { type: 'execution', processId: 'P1', start: 4, end: 5 },
    ],
  ],
] satisfies [string, CpuInterval[]][])(
  'preserves %s boundaries, including repeated process labels',
  async (_, intervals) => {
    const geometry = timelineGeometry(intervals, intervals.at(-1)!.end);
    expect(geometry.segments.map((segment) => segment.interval)).toEqual(
      intervals,
    );
    const { container } = render(<CpuTimeline run={run(intervals)} />);
    expect(container.querySelectorAll('svg > g > rect')).toHaveLength(
      intervals.length,
    );
    expect(within(await disclose()).getAllByRole('row')).toHaveLength(
      intervals.length + 1,
    );
  },
);

test('identities depend on snapshot position and stay stable across slices and rerenders', () => {
  const identity = processIdentities(processes);
  expect([...processIdentities(processes)]).toEqual([...identity]);
  expect(identity.get('P1')?.label).toBe('1 · P1');
  expect(processIdentities([...processes].reverse()).get('P1')?.label).toBe(
    '3 · P1',
  );
  expect(processIdentities([...processes].reverse()).get('P1')?.color).not.toBe(
    identity.get('P1')?.color,
  );
  const { container, rerender } = render(<CpuTimeline run={run()} />);
  const firstFill = container
    .querySelector('svg > g > rect')
    ?.getAttribute('fill');
  rerender(
    <CpuTimeline
      run={run([
        { type: 'execution', processId: 'P1', start: 0, end: 2 },
        { type: 'execution', processId: 'P1', start: 2, end: 3 },
      ])}
    />,
  );
  expect(
    [...container.querySelectorAll('svg > g > rect')].map((rect) =>
      rect.getAttribute('fill'),
    ),
  ).toEqual([firstFill, firstFill]);
});

test('distinguishes no result, an empty trace, and a summary result without trace', async () => {
  const { rerender } = render(<CpuTimeline />);
  expect(screen.getByText(/Run a simulation to view execution/)).toBeVisible();
  expect(screen.queryByRole('img')).not.toBeInTheDocument();
  rerender(<CpuTimeline run={run([])} />);
  expect(
    screen.getByText(
      'No CPU intervals to display. The run duration is 0 simulated ticks.',
    ),
  ).toBeVisible();
  expect(within(await disclose()).getAllByRole('row')).toHaveLength(1);
  const summary = run([]);
  summary.result.trace = null;
  rerender(<CpuTimeline run={summary} />);
  expect(
    screen.getByRole('heading', { name: 'CPU timeline unavailable' }),
  ).toBeVisible();
  expect(screen.queryByText('View timeline data')).not.toBeInTheDocument();
  expect(timelineGeometry([], 0).ticks).toEqual([
    { time: 0, x: expect.any(Number) },
  ]);
});

test('handles huge timestamps and subpixel intervals with bounded geometry and exact table values', async () => {
  const max = Number.MAX_SAFE_INTEGER;
  const intervals: CpuInterval[] = [
    { type: 'idle', start: 0, end: max - 1 },
    { type: 'execution', processId: 'P1', start: max - 1, end: max },
  ];
  const geometry = timelineGeometry(intervals, max);
  expect(geometry.width).toBeLessThanOrEqual(1440);
  expect(geometry.ticks.length).toBeLessThanOrEqual(5);
  expect(geometry.ticks[0].time).toBe(0);
  expect(geometry.ticks.at(-1)?.time).toBeGreaterThanOrEqual(max);
  expect(geometry.segments[1].width).toBeGreaterThan(0);
  expect(geometry.segments[1].width).toBeLessThan(1);
  expect(
    geometry.segments.every(
      (segment) => Number.isFinite(segment.x) && Number.isFinite(segment.width),
    ),
  ).toBe(true);
  const { container } = render(<CpuTimeline run={run(intervals)} />);
  expect(container.querySelectorAll('svg > g > rect')).toHaveLength(2);
  expect(container.querySelectorAll('svg > g > text')).not.toHaveLength(0);
  const table = await disclose();
  expect(within(table).getAllByRole('row')[2]).toHaveTextContent(
    '2ExecutionP19,007,199,254,740,9909,007,199,254,740,9911',
  );
  expect(
    container.querySelector('svg > g:nth-of-type(2) > text'),
  ).not.toBeInTheDocument();
});

test('omits labels that cannot fit, including long process identifiers', () => {
  const value = run();
  value.configuration = {
    ...value.configuration,
    processes: [{ id: 'W'.repeat(100), arrivalTime: 0, cpuBurst: 1 }],
  };
  value.result.trace = {
    events: [],
    intervals: [
      { type: 'execution', processId: 'W'.repeat(100), start: 0, end: 1 },
    ],
  };
  value.result.finalTime = 1;
  const { container } = render(<CpuTimeline run={value} />);
  expect(
    container
      .querySelector('svg > g > rect')
      ?.parentElement?.querySelector('text'),
  ).not.toBeInTheDocument();
  expect(screen.getByLabelText('Timeline legend')).toHaveTextContent(
    'W'.repeat(100),
  );
});

test('refuses over-budget SVG, legend, and table rendering explicitly without partial output', () => {
  const intervals: CpuInterval[] = Array.from(
    { length: TIMELINE_RENDER_LIMIT + 1 },
    (_, index) => ({
      type: 'execution',
      processId: 'P1',
      start: index,
      end: index + 1,
    }),
  );
  const { rerender } = render(<CpuTimeline run={run(intervals)} />);
  expect(
    screen.getByRole('heading', { name: 'Timeline rendering limit exceeded' }),
  ).toBeVisible();
  expect(screen.getByText(/1,001 intervals/)).toHaveTextContent(
    'metrics remain available',
  );
  expect(screen.queryByRole('img')).not.toBeInTheDocument();
  expect(screen.queryByText('View timeline data')).not.toBeInTheDocument();
  const tooManyProcesses = run();
  tooManyProcesses.configuration.processes = Array.from(
    { length: TIMELINE_RENDER_LIMIT + 1 },
    (_, index) => ({ id: String(index), arrivalTime: 0, cpuBurst: 1 }),
  );
  rerender(<CpuTimeline run={tooManyProcesses} />);
  expect(screen.getByText(/1,001 processes/)).toBeVisible();
  const bounded = run(intervals.slice(0, TIMELINE_RENDER_LIMIT));
  rerender(<CpuTimeline run={bounded} />);
  expect(screen.getByRole('img')).toBeInTheDocument();
  expect(
    timelineGeometry(bounded.result.trace!.intervals, bounded.result.finalTime)
      .segments,
  ).toHaveLength(TIMELINE_RENDER_LIMIT);
});

test('places the inspected marker on the simulated-time scale without changing full-run intervals', async () => {
  const value = run();
  const before = structuredClone(value);
  const { rerender } = render(<CpuTimeline run={value} inspectedTime={1} />);
  const marker = () =>
    screen.getByLabelText('Inspected time marker').querySelector('line')!;
  const geometry = timelineGeometry(sample, 8);
  expect(Number(marker().getAttribute('x1'))).toBeCloseTo(geometry.position(1));
  expect(screen.getByText('Inspected time: 1 simulated ticks')).toBeVisible();
  rerender(<CpuTimeline run={value} inspectedTime={4} />);
  expect(Number(marker().getAttribute('x1'))).toBeCloseTo(
    geometry.ticks.find((tick) => tick.time === 4)!.x,
  );
  expect(Number(marker().getAttribute('x2'))).toBeCloseTo(geometry.position(4));
  const table = await disclose();
  expect(within(table).getAllByRole('row')).toHaveLength(4);
  expect(value).toEqual(before);
  rerender(<CpuTimeline run={value} />);
  expect(
    screen.queryByLabelText('Inspected time marker'),
  ).not.toBeInTheDocument();
});

test('labels the short P2 and P3 segments in the convoy example without widening them', () => {
  const intervals: CpuInterval[] = [
    { type: 'execution', processId: 'P1', start: 0, end: 12 },
    { type: 'execution', processId: 'P2', start: 12, end: 13 },
    { type: 'execution', processId: 'P3', start: 13, end: 14 },
  ];
  const { container } = render(<CpuTimeline run={run(intervals)} />);
  const segments = container.querySelectorAll('svg > g > rect');
  expect(
    Number(segments[0].getAttribute('width')) /
      Number(segments[1].getAttribute('width')),
  ).toBeCloseTo(12);
  for (const label of ['P1', 'P2', 'P3'])
    expect(
      Array.from(
        container.querySelectorAll('svg > g > text'),
        (node) => node.textContent,
      ),
    ).toContain(label);
});

test.each([1, 8, 13, 14, 999, Number.MAX_SAFE_INTEGER])(
  'axis intervals are uniform and bounded for duration %s',
  (duration) => {
    const geometry = timelineGeometry(
      [{ type: 'execution', processId: 'P1', start: 0, end: duration }],
      duration,
    );
    expect(geometry.ticks.length).toBeLessThanOrEqual(8);
    expect(geometry.ticks[0].time).toBe(0);
    expect(geometry.ticks.at(-1)!.time).toBeGreaterThanOrEqual(duration);
    const step = geometry.ticks[1].time;
    const spacing = geometry.ticks[1].x - geometry.ticks[0].x;
    for (let index = 1; index < geometry.ticks.length; index++) {
      expect(geometry.ticks[index].time - geometry.ticks[index - 1].time).toBe(
        step,
      );
      expect(geometry.ticks[index].x - geometry.ticks[index - 1].x).toBeCloseTo(
        spacing,
      );
    }
  },
);

test('the fourteen-tick convoy axis uses even two-tick intervals', () => {
  expect(timelineGeometry([], 14).ticks.map((tick) => tick.time)).toEqual([
    0, 2, 4, 6, 8, 10, 12, 14,
  ]);
});

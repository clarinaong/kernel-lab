import type { CpuInterval, ProcessInput } from '../types/generated/inputs';
import { formatMetric } from '../components/metric-format';

// UI rendering caps apply to the SVG, legend, and interval table together.
// They do not change engine limits or imply support for larger browser workloads.
export const TIMELINE_RENDER_LIMIT = 1_000;
const MIN_WIDTH = 560;
const MAX_WIDTH = 1_440;
const PADDING = 24;

export function processIdentities(processes: readonly ProcessInput[]) {
  return new Map(
    processes.map((process, index) => [
      process.id,
      {
        label: `${index + 1} · ${process.id}`,
        color: [
          'var(--accent)',
          'var(--chart-series-2)',
          'var(--chart-series-3)',
          'var(--chart-series-4)',
        ][index % 4],
      },
    ]),
  );
}

export function intervalLabel(interval: CpuInterval) {
  switch (interval.type) {
    case 'execution':
      return 'Execution';
    case 'idle':
      return 'Idle';
    case 'contextSwitch':
      return 'Context switch';
  }
}

export function timelineGeometry(
  intervals: readonly CpuInterval[],
  finalTime: number,
) {
  const width = Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, intervals.length * 48));
  const plotWidth = width - PADDING * 2;
  const position = (time: number) =>
    PADDING + (finalTime > 0 ? (time / finalTime) * plotWidth : 0);
  // Estimate label space from the largest timestamp, then generate at most five
  // ticks. No iteration or allocation depends on the number of simulated ticks.
  const labelWidth =
    formatMetric(finalTime, { format: 'count' }).length * 8 + 24;
  const tickCount = Math.min(
    5,
    Math.max(2, Math.floor(plotWidth / labelWidth) + 1),
  );
  const ticks = [
    ...new Set(
      Array.from({ length: tickCount }, (_, index) =>
        Math.floor(finalTime * (index / (tickCount - 1))),
      ),
    ),
  ];
  return {
    width,
    position,
    ticks: ticks.map((time) => ({ time, x: position(time) })),
    segments: intervals.map((interval, index) => ({
      interval,
      index,
      x: position(interval.start),
      // Compute duration before scaling: subtracting two large scaled positions
      // could erase a tiny interval. Never widen or merge it for legibility.
      width:
        finalTime > 0
          ? ((interval.end - interval.start) / finalTime) * plotWidth
          : 0,
    })),
  };
}

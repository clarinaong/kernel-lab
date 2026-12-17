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
  const labelWidth =
    formatMetric(finalTime, { format: 'count' }).length * 8 + 24;
  const desiredIntervals = Math.max(
    1,
    Math.min(7, Math.floor(plotWidth / labelWidth)),
  );
  const rawStep = finalTime > 0 ? finalTime / desiredIntervals : 1;
  const magnitude = 10 ** Math.floor(Math.log10(Math.max(1, rawStep)));
  const fraction = rawStep / magnitude;
  const step =
    (fraction <= 1 ? 1 : fraction <= 2 ? 2 : fraction <= 5 ? 5 : 10) *
    magnitude;
  const axisEnd = finalTime > 0 ? Math.ceil(finalTime / step) * step : 0;
  const position = (time: number) =>
    PADDING + (axisEnd > 0 ? (time / axisEnd) * plotWidth : 0);
  const ticks = Array.from(
    { length: axisEnd > 0 ? Math.round(axisEnd / step) + 1 : 1 },
    (_, index) => index * step,
  );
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
        axisEnd > 0
          ? ((interval.end - interval.start) / axisEnd) * plotWidth
          : 0,
    })),
  };
}

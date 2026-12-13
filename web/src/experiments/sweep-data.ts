import type { Comparison, Row } from './store';

export type CpuSweepMetric = 'waiting' | 'response' | 'utilization';
export type SweepPoint = { value: number; rows: Row[] };
export function sweepPoints(comparison: Comparison): SweepPoint[] {
  return (
    comparison.snapshot.sweep?.values.map((value) => ({
      value,
      rows: comparison.rows.filter((row) => row.value === value),
    })) ?? []
  );
}
export function sweepMetric(
  row: Row | undefined,
  cpu: boolean,
  metric: CpuSweepMetric,
) {
  if (row?.status !== 'completed') return null;
  return cpu
    ? metric === 'utilization'
      ? row.cpu?.cpuUtilization
      : row.cpu?.[metric]?.mean
    : row.memory?.faultRate;
}

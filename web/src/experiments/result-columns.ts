import type { ComparisonColumn } from '../components/comparison-table';
import type { Row } from './store';

const identity: ComparisonColumn<Row>[] = [
  { id: 'algorithm', header: 'Algorithm', render: (row) => row.label },
  {
    id: 'status',
    header: 'Status',
    render: (row) => (row.error ? `${row.status}: ${row.error}` : row.status),
  },
];
export const cpuColumns: ComparisonColumn<Row>[] = [
  ...identity,
  ...(['waiting', 'turnaround', 'response'] as const).map((kind) => ({
    id: kind,
    header: `Mean ${kind} (simulated ticks)`,
    numeric: true as const,
    format: 'ticks' as const,
    value: (row: Row) => row.cpu?.[kind]?.mean,
  })),
  {
    id: 'p95',
    header: 'P95 waiting (simulated ticks)',
    numeric: true,
    format: 'ticks',
    value: (row) => row.cpu?.waiting?.p95,
  },
  {
    id: 'utilization',
    header: 'CPU utilization',
    numeric: true,
    format: 'percentage',
    value: (row) => row.cpu?.cpuUtilization,
  },
  {
    id: 'throughput',
    header: 'Throughput (processes / simulated tick)',
    numeric: true,
    format: 'throughput',
    value: (row) => row.cpu?.throughput,
  },
  {
    id: 'switches',
    header: 'Context switches',
    numeric: true,
    format: 'count',
    value: (row) => row.cpu?.contextSwitchCount,
  },
  {
    id: 'switchTime',
    header: 'Switch time (simulated ticks)',
    numeric: true,
    format: 'ticks',
    value: (row) => row.cpu?.contextSwitchTime,
  },
];
export const memoryColumns: ComparisonColumn<Row>[] = [
  ...identity,
  ...(
    [
      'processedReferences',
      'hits',
      'faults',
      'evictions',
      'hitRate',
      'faultRate',
    ] as const
  ).map((key, index) => ({
    id: key,
    header: [
      'Reference count',
      'Hits',
      'Faults',
      'Evictions',
      'Hit rate',
      'Fault rate',
    ][index],
    numeric: true as const,
    format: index < 4 ? ('count' as const) : ('percentage' as const),
    value: (row: Row) => row.memory?.[key],
  })),
];

import { createRoot } from 'react-dom/client';
import { ComparisonTable } from '../../../src/components/comparison-table';
import type { ComparisonColumn } from '../../../src/components/comparison-table';
import type {
  LatencyMetrics,
  MemoryMetrics,
} from '../../../src/types/generated/inputs';
import '../../../src/style.css';

type CpuFixture = {
  id: string;
  algorithm: string;
  waiting: LatencyMetrics;
  throughput: number | null;
  description: string;
};
type MemoryFixture = {
  id: string;
  algorithm: string;
  metrics: MemoryMetrics | null;
  description: string;
};
const cpu: readonly CpuFixture[] = Object.freeze([
  Object.freeze({
    id: 'cpu-b',
    algorithm: `CPU fixture B ${'LongName'.repeat(10)}`,
    waiting: Object.freeze({ mean: 8.33333, p50: 8, p95: 12 }),
    throughput: 0.000000123,
    description: `CPU fixture description ${'LongDescription'.repeat(10)}`,
  }),
  Object.freeze({
    id: 'cpu-a',
    algorithm: 'CPU fixture A',
    waiting: Object.freeze({ mean: null, p50: null, p95: null }),
    throughput: 0,
    description: 'No latency measurements in this fixture.',
  }),
]);
const memory: readonly MemoryFixture[] = Object.freeze([
  Object.freeze({
    id: 'memory-b',
    algorithm: `Memory fixture B ${'LongName'.repeat(10)}`,
    metrics: Object.freeze({
      processedReferences: 100,
      hits: 75,
      faults: 25,
      evictions: 0,
      hitRate: 0.75,
      faultRate: 0.25,
    }),
    description: `Memory fixture description ${'LongDescription'.repeat(10)}`,
  }),
  Object.freeze({
    id: 'memory-a',
    algorithm: 'Memory fixture A',
    metrics: null,
    description: 'No results in this fixture.',
  }),
]);
const cpuColumns: ComparisonColumn<CpuFixture>[] = [
  {
    id: 'algorithm',
    header: 'Algorithm fixture',
    render: (row) => row.algorithm,
  },
  {
    id: 'mean',
    header: 'Mean waiting (simulated ticks)',
    numeric: true,
    format: 'ticks',
    value: (row) => row.waiting.mean,
  },
  {
    id: 'p95',
    header: 'P95 waiting (simulated ticks)',
    numeric: true,
    format: 'ticks',
    value: (row) => row.waiting.p95,
  },
  {
    id: 'throughput',
    header: 'Throughput (processes per tick)',
    numeric: true,
    format: 'throughput',
    value: (row) => row.throughput,
  },
  {
    id: 'description',
    header: 'Description',
    render: (row) => row.description,
  },
];
const memoryColumns: ComparisonColumn<MemoryFixture>[] = [
  {
    id: 'algorithm',
    header: 'Algorithm fixture',
    render: (row) => row.algorithm,
  },
  {
    id: 'faults',
    header: 'Page faults',
    numeric: true,
    format: 'count',
    value: (row) => row.metrics?.faults,
  },
  {
    id: 'hitRate',
    header: 'Hit rate',
    numeric: true,
    format: 'percentage',
    value: (row) => row.metrics?.hitRate,
  },
  {
    id: 'evictions',
    header: 'Evictions',
    numeric: true,
    format: 'count',
    value: (row) => row.metrics?.evictions,
  },
  {
    id: 'description',
    header: 'Description',
    render: (row) => row.description,
  },
];
const params = new URL(window.location.href).searchParams;
const theme = params.get('theme') ?? 'light';
document.documentElement.dataset.theme = theme;
document.documentElement.style.colorScheme = theme;

createRoot(document.getElementById('root')!).render(
  <main
    style={{
      maxWidth: '72rem',
      padding: '1.5rem',
      margin: 'auto',
      display: 'grid',
      gap: '1.5rem',
    }}
  >
    <h1 className="text-heading">Comparison table fixtures</h1>
    <p className="text-secondary">
      Presentation checks only; these are CPU and memory fixtures, not
      simulation results.
    </p>
    <ComparisonTable
      caption="CPU comparison fixtures"
      columns={cpuColumns}
      rows={cpu}
      rowKey={(row) => row.id}
      rowHeader="algorithm"
      emptyMessage="No CPU fixture results."
    />
    <ComparisonTable
      caption="Memory comparison fixtures"
      columns={memoryColumns}
      rows={memory}
      rowKey={(row) => row.id}
      rowHeader="algorithm"
      emptyMessage="No memory fixture results."
    />
    <ComparisonTable
      caption="Empty comparison fixture"
      columns={cpuColumns}
      rows={[]}
      rowKey={(row) => row.id}
      rowHeader="algorithm"
      emptyMessage="No comparison results are available yet."
    />
    <ComparisonTable
      caption="Compact comparison fixture"
      columns={[
        { id: 'name', header: 'Name', render: (row: { id: string }) => row.id },
      ]}
      rows={[{ id: 'Only fixture' }]}
      rowKey={(row) => row.id}
      rowHeader="name"
      emptyMessage="No fixtures."
    />
  </main>,
);

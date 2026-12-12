import { createRoot } from 'react-dom/client';
import {
  BarComparisonChart,
  ParameterSweepChart,
} from '../../../src/components/statistical-charts';
import type { ChartSeries } from '../../../src/components/chart-data';
import type {
  LatencyMetrics,
  MemoryMetrics,
} from '../../../src/types/generated/inputs';
import '../../../src/style.css';

type CpuFixture = { id: string; algorithm: string; latency: LatencyMetrics };
const cpu: readonly CpuFixture[] = Object.freeze([
  Object.freeze({
    id: 'b',
    algorithm: 'CPU fixture B',
    latency: Object.freeze({ mean: 8.3333, p50: 8, p95: 12 }),
  }),
  Object.freeze({
    id: 'a',
    algorithm: 'CPU fixture A',
    latency: Object.freeze({ mean: 0, p50: 0, p95: 0 }),
  }),
  Object.freeze({
    id: 'c',
    algorithm: 'CPU fixture C',
    latency: Object.freeze({ mean: null, p50: null, p95: null }),
  }),
]);
const cpuSeries: readonly ChartSeries<CpuFixture>[] = [
  { id: 'mean', name: 'Mean waiting', value: (row) => row.latency.mean },
  { id: 'p95', name: 'P95 waiting', value: (row) => row.latency.p95 },
];
type MemoryFixture = {
  id: string;
  frames: number;
  metrics: MemoryMetrics | null;
};
const memory: readonly MemoryFixture[] = Object.freeze([
  Object.freeze({
    id: 'two',
    frames: 2,
    metrics: Object.freeze({
      processedReferences: 100,
      hits: 25,
      faults: 75,
      evictions: 73,
      hitRate: 0.25,
      faultRate: 0.75,
    }),
  }),
  Object.freeze({ id: 'four', frames: 4, metrics: null }),
  Object.freeze({
    id: 'six',
    frames: 6,
    metrics: Object.freeze({
      processedReferences: 100,
      hits: 75,
      faults: 25,
      evictions: 19,
      hitRate: 0.75,
      faultRate: 0.25,
    }),
  }),
  Object.freeze({
    id: 'eight',
    frames: 8,
    metrics: Object.freeze({
      processedReferences: 100,
      hits: 90,
      faults: 10,
      evictions: 2,
      hitRate: 0.9,
      faultRate: 0.1,
    }),
  }),
]);
const memorySeries: readonly ChartSeries<MemoryFixture>[] = [
  { id: 'hit', name: 'Hit rate', value: (row) => row.metrics?.hitRate },
  {
    id: 'fault',
    name: 'Fault rate with a long readable legend name',
    value: (row) => row.metrics?.faultRate,
  },
];
const params = new URL(window.location.href).searchParams;
const theme = params.get('theme') ?? 'light';
document.documentElement.dataset.theme = theme;
document.documentElement.style.colorScheme = theme;
const rateAxis = {
  label: 'Reference rate',
  unit: '%',
  format: 'percentage' as const,
};

createRoot(document.getElementById('root')!).render(
  <main
    style={{
      maxWidth: '72rem',
      padding: '1.5rem',
      margin: 'auto',
      display: 'grid',
      gap: '2rem',
    }}
  >
    <h1 className="text-heading">Statistical chart fixtures</h1>
    <p className="text-secondary">
      Presentation checks only. These CPU and memory values are test fixtures,
      not simulation results.
    </p>
    <BarComparisonChart
      title="CPU comparison fixture"
      data={cpu}
      series={cpuSeries}
      rowKey={(row) => row.id}
      category={(row) => row.algorithm}
      xAxis={{ label: 'Algorithm' }}
      yAxis={{ label: 'Waiting time', format: 'ticks' }}
    />
    <ParameterSweepChart
      title="Memory sweep fixture"
      data={memory}
      series={memorySeries}
      rowKey={(row) => row.id}
      x={(row) => row.frames}
      xAxis={{ label: 'Frame count', format: 'count', unit: 'frames' }}
      yAxis={rateAxis}
      xDomain={[3, 7]}
      yDomain={[0.4, 0.6]}
    />
    <ParameterSweepChart
      title="Single-series zero fixture"
      data={[memory[2], memory[3]]}
      series={[{ id: 'zero', name: 'Zero-valued fixture', value: () => 0 }]}
      rowKey={(row) => row.id}
      x={(row) => row.frames}
      xAxis={{ label: 'Frame count', format: 'count' }}
      yAxis={{ label: 'Count', format: 'count' }}
    />
    <BarComparisonChart
      title="Unavailable fixture"
      data={[cpu[2]]}
      series={cpuSeries}
      rowKey={(row) => row.id}
      category={(row) => row.algorithm}
      xAxis={{ label: 'Algorithm' }}
      yAxis={{ label: 'Waiting time', format: 'ticks' }}
    />
  </main>,
);

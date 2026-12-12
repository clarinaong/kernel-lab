import { createRoot } from 'react-dom/client';
import { MetricDisplay, MetricGroup } from '../../../src/components/metrics';
import type {
  LatencyMetrics,
  MemoryMetrics,
} from '../../../src/types/generated/inputs';
import '../../../src/style.css';

const memory: MemoryMetrics = Object.freeze({
  processedReferences: 100,
  hits: 75,
  faults: 25,
  evictions: 12,
  hitRate: 0.75,
  faultRate: 0.25,
});
const waiting: LatencyMetrics = Object.freeze({
  mean: 8.333333,
  p50: 8,
  p95: 12,
});
const missing: LatencyMetrics = Object.freeze({
  mean: null,
  p50: null,
  p95: null,
});
const theme =
  new URL(window.location.href).searchParams.get('theme') ?? 'light';
document.documentElement.dataset.theme = theme;
document.documentElement.style.colorScheme = theme;

createRoot(document.getElementById('root')!).render(
  <main style={{ maxWidth: '72rem', padding: '1.5rem', margin: 'auto' }}>
    <h1 className="text-heading">Metric fixtures</h1>
    <p className="mb-6 text-secondary">
      Presentation checks only; these values are test fixtures.
    </p>
    <MetricGroup>
      <MetricDisplay
        label="Page faults"
        value={memory.faults}
        format="count"
        unit="page faults"
      />
      <MetricDisplay
        label="Mean waiting time"
        value={waiting.mean}
        format="ticks"
        explanation="Mean time spent in the ready queue."
      />
      <MetricDisplay
        label="Hit rate"
        value={memory.hitRate}
        format="percentage"
      />
      <MetricDisplay
        label="Throughput"
        value={0.000000123}
        format="throughput"
        explanation="A small nonzero fixture remains visible."
      />
      <MetricDisplay label="Zero count" value={0} format="count" />
      <MetricDisplay
        label="Missing measurement"
        value={missing.mean}
        format="ticks"
      />
      <MetricDisplay
        label="Explicit locale"
        value={1234.567}
        format="ticks"
        locale="de-DE"
      />
      <MetricDisplay
        label={`Long label ${'WrappingLabel'.repeat(8)}`}
        value={12.345}
        explanation={`Long explanation ${'WrappingExplanation'.repeat(12)}`}
      />
    </MetricGroup>
  </main>,
);

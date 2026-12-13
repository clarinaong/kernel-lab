import { ComparisonTable } from '../components/comparison-table';
import type { ComparisonColumn } from '../components/comparison-table';
import { MetricDisplay, MetricGroup } from '../components/metrics';
import { formatMetric } from '../components/metric-format';
import { EmptyState } from '../components/states';
import type { OccupiedFrame } from '../types/generated/inputs';
import { policies } from './draft';
import type { CompletedMemoryRun } from './store';

// Bound DOM work independently from engine limits. Preserve the entire result
// in feature state; never silently truncate occupied frames for display.
export const FRAME_RENDER_LIMIT = 1_000;
const columns: ComparisonColumn<OccupiedFrame>[] = [
  {
    id: 'frame',
    header: 'Frame index (zero-based)',
    numeric: true,
    format: 'count',
    value: (row) => row.frameIndex,
  },
  {
    id: 'page',
    header: 'Page',
    numeric: true,
    format: 'count',
    value: (row) => row.page,
  },
];
export function MemoryResults({ run }: { run: CompletedMemoryRun }) {
  const { metrics, finalFrames } = run.result;
  return (
    <section aria-labelledby="memory-results-heading" className="space-y-6">
      <div>
        <h2 id="memory-results-heading" className="text-xl font-semibold">
          Completed-run results
        </h2>
        <p className="mt-2 text-secondary">
          {
            policies.find(
              (policy) => policy.value === run.configuration.algorithm.type,
            )?.label
          }{' '}
          · {formatMetric(run.configuration.frameCount, { format: 'count' })}{' '}
          configured frames
        </p>
        <p className="text-label text-secondary">
          Final totals for the completed run. Counts describe page references.
          Rates are percentages of processed references.
        </p>
      </div>
      <MetricGroup>
        <MetricDisplay
          label="References"
          value={metrics.processedReferences}
          format="count"
        />
        <MetricDisplay label="Hits" value={metrics.hits} format="count" />
        <MetricDisplay label="Faults" value={metrics.faults} format="count" />
        <MetricDisplay
          label="Evictions"
          value={metrics.evictions}
          format="count"
        />
        <MetricDisplay
          label="Hit rate"
          value={metrics.hitRate}
          format="percentage"
        />
        <MetricDisplay
          label="Fault rate"
          value={metrics.faultRate}
          format="percentage"
        />
      </MetricGroup>
      {finalFrames.length > FRAME_RENDER_LIMIT ? (
        <EmptyState
          headingLevel={3}
          heading="Final frames rendering limit exceeded"
          description={`The table supports up to ${FRAME_RENDER_LIMIT.toLocaleString('en-US')} occupied frames. This completed run exceeds the display limit; its metrics remain available. Use fewer references to inspect final frames.`}
        />
      ) : (
        <ComparisonTable
          caption="Final occupied frames"
          columns={columns}
          rows={finalFrames}
          rowKey={(row) => String(row.frameIndex)}
          rowHeader="frame"
          emptyMessage="No frames are occupied because no pages were referenced."
        />
      )}
      <p className="text-label text-secondary">
        Only occupied frames are listed. Unused configured frames have no rows.
      </p>
    </section>
  );
}

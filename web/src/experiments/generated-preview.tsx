import { ComparisonTable } from '../components/comparison-table';
import type { Materialized } from './generation';
import { presets } from './generation';

export const PROCESS_PREVIEW_LIMIT = 12;
export const REFERENCE_PREVIEW_LIMIT = 32;
const labels: Record<string, string> = {
  seed: 'Seed',
  processCount: 'Process count',
  maxArrivalTime: 'Maximum arrival (simulated ticks)',
  minCpuBurst: 'Minimum burst (simulated ticks)',
  maxCpuBurst: 'Maximum burst (simulated ticks)',
  referenceCount: 'Reference count',
  pageCount: 'Page count',
  startingPage: 'Starting page',
  workingSetSize: 'Working-set size',
  phaseLength: 'Phase length (references)',
  hotAccessPercentage: 'Hot-access percentage',
  preset: 'Preset',
  type: 'Pattern',
  pattern: 'Repeated pattern',
};
export function GeneratedPreview({ value }: { value: Materialized }) {
  const { workload } = value;
  const total =
    value.module === 'cpu'
      ? value.workload.processes.length
      : value.workload.references.length;
  const limit =
    value.module === 'cpu' ? PROCESS_PREVIEW_LIMIT : REFERENCE_PREVIEW_LIMIT;
  return (
    <section aria-label="Generated workload" className="space-y-4">
      <p>
        Total: {total.toLocaleString('en-US')}{' '}
        {value.module === 'cpu' ? 'processes' : 'references'}.
      </p>
      <p>
        {total === 0
          ? 'Empty workload; no preview entries.'
          : `Preview: entries 1–${Math.min(total, limit)} of ${total.toLocaleString('en-US')}, in generation order.`}
      </p>
      {value.module === 'cpu' ? (
        <ComparisonTable
          caption="Generated process preview (simulated ticks)"
          rows={value.workload.processes.slice(0, limit)}
          rowKey={(row) => row.id}
          rowHeader="id"
          emptyMessage="No generated processes."
          columns={[
            { id: 'id', header: 'Process', render: (row) => row.id },
            {
              id: 'arrival',
              header: 'Arrival',
              numeric: true,
              format: 'ticks',
              value: (row) => row.arrivalTime,
            },
            {
              id: 'burst',
              header: 'CPU burst',
              numeric: true,
              format: 'ticks',
              value: (row) => row.cpuBurst,
            },
          ]}
        />
      ) : (
        <p className="break-words" aria-label="Generated reference preview">
          {value.workload.references.slice(0, limit).join(', ') || 'Empty'}
        </p>
      )}
      <details>
        <summary>Reproducibility details</summary>
        <p>Generator version: {workload.generatorVersion || 'Not available'}</p>
        {'presetVersion' in workload && (
          <p>Preset version: {workload.presetVersion || 'Not available'}</p>
        )}
        {'pattern' in workload && <p>Pattern: {workload.pattern}</p>}
        <dl className="space-y-2">
          {Object.entries(workload.config).map(([key, value]) => (
            <div key={key}>
              <dt className="font-semibold">{labels[key] ?? key}</dt>
              <dd className="break-words">
                {Array.isArray(value)
                  ? `${value.slice(0, REFERENCE_PREVIEW_LIMIT).join(', ')} (preview of first ${Math.min(value.length, REFERENCE_PREVIEW_LIMIT)} of ${value.length} configured pages)`
                  : key === 'preset'
                    ? (presets.find((preset) => preset.value === value)
                        ?.label ?? String(value))
                    : String(value)}
              </dd>
            </div>
          ))}
        </dl>
      </details>
    </section>
  );
}

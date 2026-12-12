import { ComparisonTable } from '../components/comparison-table';
import type { ComparisonColumn } from '../components/comparison-table';
import { MetricDisplay, MetricGroup } from '../components/metrics';
import type { ProcessMetrics } from '../types/generated/inputs';
import type { CompletedRun } from './store';

const columns: ComparisonColumn<ProcessMetrics>[] = [
  { id: 'process', header: 'Process', render: (row) => row.processId },
  {
    id: 'completion',
    header: 'Completion (ticks)',
    numeric: true,
    format: 'ticks',
    value: (row) => row.completionTime,
  },
  {
    id: 'turnaround',
    header: 'Turnaround (ticks)',
    numeric: true,
    format: 'ticks',
    value: (row) => row.turnaroundTime,
  },
  {
    id: 'waiting',
    header: 'Waiting (ticks)',
    numeric: true,
    format: 'ticks',
    value: (row) => row.waitingTime,
  },
  {
    id: 'response',
    header: 'Response (ticks)',
    numeric: true,
    format: 'ticks',
    value: (row) => row.responseTime,
  },
];
const labels = {
  fcfs: 'FCFS',
  sjf: 'SJF',
  srtf: 'SRTF',
  roundRobin: 'Round Robin',
  mlfq: 'MLFQ',
};

export function CpuResults({ run }: { run: CompletedRun }) {
  const { aggregates } = run.result;
  return (
    <section aria-labelledby="cpu-results-heading" className="space-y-6">
      <div>
        <h2 id="cpu-results-heading" className="text-xl font-semibold">
          Completed-run metrics
        </h2>
        <p className="mt-2 text-secondary">
          {labels[run.configuration.algorithm.type]} ·{' '}
          {run.configuration.processes.length} processes ·{' '}
          {run.configuration.contextSwitchOverhead} simulated ticks of
          context-switch overhead
        </p>
        <p className="text-label text-secondary">
          All time values are simulated ticks.
        </p>
      </div>
      <MetricGroup>
        <MetricDisplay
          label="Completed processes"
          value={aggregates.completedProcesses}
          format="count"
        />
        <MetricDisplay
          label="Total duration"
          value={aggregates.totalDuration}
          format="ticks"
        />
        <MetricDisplay
          label="Busy time"
          value={aggregates.busyTime}
          format="ticks"
        />
        <MetricDisplay
          label="Idle time"
          value={aggregates.idleTime}
          format="ticks"
        />
        <MetricDisplay
          label="Context-switch time"
          value={aggregates.contextSwitchTime}
          format="ticks"
        />
        <MetricDisplay
          label="Context switches"
          value={aggregates.contextSwitchCount}
          format="count"
        />
        <MetricDisplay
          label="CPU utilization"
          value={aggregates.cpuUtilization}
          format="percentage"
        />
        <MetricDisplay
          label="Throughput"
          value={aggregates.throughput}
          format="throughput"
        />
      </MetricGroup>
      <MetricGroup>
        {(['waiting', 'turnaround', 'response'] as const).map((kind) => (
          <div key={kind} className="space-y-4">
            <h3 className="font-semibold capitalize">{kind} time</h3>
            <MetricDisplay
              label={`Mean ${kind} time`}
              value={aggregates[kind].mean}
              format="ticks"
            />
            <MetricDisplay
              label={`Median ${kind} time`}
              value={aggregates[kind].p50}
              format="ticks"
            />
            <MetricDisplay
              label={`95th percentile ${kind} time`}
              value={aggregates[kind].p95}
              format="ticks"
            />
          </div>
        ))}
      </MetricGroup>
      <ComparisonTable
        caption="Per-process metrics (simulated ticks)"
        columns={columns}
        rows={run.result.metrics}
        rowKey={(row) => row.processId}
        rowHeader="process"
        emptyMessage="No processes were submitted."
      />
    </section>
  );
}

import { GeneratedPreview } from './generated-preview';
import { ComparisonTable } from '../components/comparison-table';
import type { ComparisonColumn } from '../components/comparison-table';
import { BarComparisonChart } from '../components/statistical-charts';
import { cpuPolicies } from './store';
import { policies as memoryPolicies } from '../memory/draft';
import type { Comparison, Row, Snapshot } from './store';

const identity: ComparisonColumn<Row>[] = [
  { id: 'algorithm', header: 'Algorithm', render: (row) => row.label },
  {
    id: 'status',
    header: 'Status',
    render: (row) => (row.error ? `${row.status}: ${row.error}` : row.status),
  },
];
const cpuColumns: ComparisonColumn<Row>[] = [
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
const memoryColumns: ComparisonColumn<Row>[] = [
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
export function ExperimentResults({ comparison }: { comparison: Comparison }) {
  const cpu = comparison.snapshot.module === 'cpu';
  const successful = comparison.rows.filter(
    (row) => row.status === 'completed',
  );
  return (
    <div className="space-y-6">
      <p>
        CPU durations use simulated ticks. Memory counts describe page
        references. Results depend on the workload and settings.
      </p>
      <ComparisonTable
        caption={
          cpu
            ? 'CPU algorithm comparison'
            : 'Page replacement algorithm comparison'
        }
        columns={cpu ? cpuColumns : memoryColumns}
        rows={comparison.rows}
        rowKey={(row) => row.policy}
        rowHeader="algorithm"
        emptyMessage="No algorithms selected."
      />
      <BarComparisonChart
        title={cpu ? 'Mean waiting time' : 'Page fault count'}
        data={successful}
        rowKey={(row) => row.policy}
        category={(row) => row.label}
        series={[
          {
            id: 'metric',
            name: cpu ? 'Mean waiting' : 'Faults',
            value: (row) => (cpu ? row.cpu?.waiting?.mean : row.memory?.faults),
          },
        ]}
        xAxis={{ label: 'Algorithm' }}
        yAxis={{
          label: cpu ? 'Mean waiting' : 'Page faults',
          unit: cpu ? 'simulated ticks' : 'references',
          format: cpu ? 'ticks' : 'count',
        }}
      />
      {successful.length > 0 && (
        <details>
          <summary>Comparison workload and settings snapshot</summary>
          <p>
            One shared workload in original input order. Only policy settings
            vary.
          </p>
          {comparison.snapshot.provenance ? (
            <>
              <GeneratedPreview value={comparison.snapshot.provenance} />
              <AlgorithmSettings snapshot={comparison.snapshot} />
              <p>
                {comparison.snapshot.module === 'cpu'
                  ? `Context-switch overhead: ${comparison.snapshot.inputs[0].contextSwitchOverhead} simulated ticks per switch.`
                  : `Shared frame count: ${comparison.snapshot.inputs[0].frameCount}`}
              </p>
            </>
          ) : comparison.snapshot.module === 'cpu' ? (
            <>
              <p>
                Context-switch overhead:{' '}
                {comparison.snapshot.inputs[0].contextSwitchOverhead} simulated
                ticks per switch.
              </p>
              <ComparisonTable
                caption="Shared processes in input order"
                rows={comparison.snapshot.inputs[0].processes.map(
                  (process, index) => ({ ...process, index }),
                )}
                rowKey={(row) => String(row.index)}
                rowHeader="id"
                emptyMessage="No processes were submitted."
                columns={[
                  { id: 'id', header: 'Process', render: (row) => row.id },
                  {
                    id: 'arrival',
                    header: 'Arrival (simulated ticks)',
                    numeric: true,
                    format: 'ticks',
                    value: (row) => row.arrivalTime,
                  },
                  {
                    id: 'burst',
                    header: 'CPU burst (simulated ticks)',
                    numeric: true,
                    format: 'ticks',
                    value: (row) => row.cpuBurst,
                  },
                ]}
              />
              <ul>
                {comparison.snapshot.inputs.map(({ algorithm }, index) => (
                  <li key={algorithm.type}>
                    {comparison.rows[index].label}
                    {algorithm.type === 'roundRobin' &&
                      `: quantum ${algorithm.timeQuantum} simulated ticks`}
                    {algorithm.type === 'mlfq' &&
                      `: queue quantums ${algorithm.timeQuantums.join(', ')} simulated ticks; boosts ${algorithm.priorityBoostInterval === null ? 'disabled' : `every ${algorithm.priorityBoostInterval} simulated ticks`}`}
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <>
              <p>
                Shared frame count: {comparison.snapshot.inputs[0].frameCount}
              </p>
              <p className="break-words">
                References in input order:{' '}
                {comparison.snapshot.inputs[0].references.join(', ') ||
                  'Empty workload'}
              </p>
              <p>
                Policies: {comparison.rows.map((row) => row.label).join(', ')}
              </p>
            </>
          )}
        </details>
      )}
    </div>
  );
}

function AlgorithmSettings({ snapshot }: { snapshot: Snapshot }) {
  return (
    <ul>
      {snapshot.inputs.map(({ algorithm }) => (
        <li key={algorithm.type}>
          {
            [...cpuPolicies, ...memoryPolicies].find(
              (policy) => policy.value === algorithm.type,
            )?.label
          }
          {algorithm.type === 'roundRobin' &&
            `: quantum ${algorithm.timeQuantum} simulated ticks`}
          {algorithm.type === 'mlfq' &&
            `: queue quantums ${algorithm.timeQuantums.join(', ')} simulated ticks; boosts ${algorithm.priorityBoostInterval === null ? 'disabled' : `every ${algorithm.priorityBoostInterval} simulated ticks`}`}
        </li>
      ))}
    </ul>
  );
}

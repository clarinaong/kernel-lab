import type { SweepParameter } from './sweep';
import { GeneratedPreview } from './generated-preview';
import { ComparisonTable } from '../components/comparison-table';
import { BarComparisonChart } from '../components/statistical-charts';
import { cpuPolicies } from './store';
import { policies as memoryPolicies } from '../memory/draft';
import { cpuColumns, memoryColumns } from './result-columns';
import type { Comparison, Snapshot } from './store';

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
        <ComparisonSnapshot snapshot={comparison.snapshot} />
      )}
    </div>
  );
}

function AlgorithmSettings({
  snapshot,
  sweptParameter,
}: {
  snapshot: Snapshot;
  sweptParameter?: SweepParameter;
}) {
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
            (sweptParameter === 'quantum'
              ? ': quantum is swept'
              : `: quantum ${algorithm.timeQuantum} simulated ticks`)}
          {algorithm.type === 'mlfq' &&
            `: queue quantums ${algorithm.timeQuantums.join(', ')} simulated ticks; boosts ${algorithm.priorityBoostInterval === null ? 'disabled' : `every ${algorithm.priorityBoostInterval} simulated ticks`}`}
        </li>
      ))}
    </ul>
  );
}

export function ComparisonSnapshot({
  snapshot,
  sweptParameter,
}: {
  snapshot: Snapshot;
  sweptParameter?: SweepParameter;
}) {
  return (
    <details>
      <summary>
        {sweptParameter
          ? 'Sweep workload and fixed settings snapshot'
          : 'Comparison workload and settings snapshot'}
      </summary>
      <p>
        {sweptParameter
          ? 'One shared workload in original input order. Only the swept parameter and policy vary; other settings are fixed.'
          : 'One shared workload in original input order. Only policy settings vary.'}
      </p>
      {snapshot.provenance ? (
        <>
          <GeneratedPreview value={snapshot.provenance} />
          <AlgorithmSettings
            snapshot={snapshot}
            sweptParameter={sweptParameter}
          />
          <p>
            {snapshot.module === 'cpu'
              ? sweptParameter === 'overhead'
                ? 'Context-switch overhead is swept.'
                : `Context-switch overhead: ${snapshot.inputs[0].contextSwitchOverhead} simulated ticks per switch.`
              : sweptParameter === 'frames'
                ? 'Frame count is swept.'
                : `Shared frame count: ${snapshot.inputs[0].frameCount}`}
          </p>
        </>
      ) : snapshot.module === 'cpu' ? (
        <>
          <p>
            {sweptParameter === 'overhead'
              ? 'Context-switch overhead is swept.'
              : `Context-switch overhead: ${snapshot.inputs[0].contextSwitchOverhead} simulated ticks per switch.`}
          </p>
          <ComparisonTable
            caption="Shared processes in input order"
            rows={snapshot.inputs[0].processes.map((process, index) => ({
              ...process,
              index,
            }))}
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
          <AlgorithmSettings
            snapshot={snapshot}
            sweptParameter={sweptParameter}
          />
        </>
      ) : (
        <>
          <p>
            {sweptParameter === 'frames'
              ? 'Frame count is swept.'
              : `Shared frame count: ${snapshot.inputs[0].frameCount}`}
          </p>
          <p className="break-words">
            References in input order:{' '}
            {snapshot.inputs[0].references.join(', ') || 'Empty workload'}
          </p>
          <p>
            Policies:{' '}
            {snapshot.inputs
              .map(
                (input) =>
                  [...cpuPolicies, ...memoryPolicies].find(
                    (policy) => policy.value === input.algorithm.type,
                  )?.label,
              )
              .join(', ')}
          </p>
        </>
      )}
    </details>
  );
}

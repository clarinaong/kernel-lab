import { useState } from 'react';
import { Select } from '../components/controls';
import { ComparisonTable } from '../components/comparison-table';
import type { ComparisonColumn } from '../components/comparison-table';
import { ParameterSweepChart } from '../components/statistical-charts';
import { ComparisonSnapshot } from './results';
import { cpuColumns, memoryColumns } from './result-columns';
import { parameters } from './sweep';
import type { Comparison, Row, Snapshot } from './store';

import { sweepPoints, sweepMetric } from './sweep-data';
import type { CpuSweepMetric, SweepPoint } from './sweep-data';
export function SweepResults({ comparison }: { comparison: Comparison }) {
  const [metric, setMetric] = useState<CpuSweepMetric>('waiting');
  const { snapshot } = comparison;
  const sweep = snapshot.sweep;
  if (!sweep) return null;
  const cpu = snapshot.module === 'cpu';
  const parameter = parameters[sweep.parameter];
  const policies = comparison.rows.slice(0, sweep.policyCount);
  const points = sweepPoints(comparison);
  const title = cpu
    ? metric === 'waiting'
      ? 'Mean waiting time'
      : metric === 'response'
        ? 'Mean response time'
        : 'CPU utilization'
    : 'Fault rate';
  const columns: ComparisonColumn<Row>[] = [
    {
      id: 'parameter',
      header: `${parameter.label} (${parameter.unit})`,
      numeric: true,
      format: 'count',
      value: (row) => row.value,
    },
    ...(cpu ? cpuColumns : memoryColumns),
  ];
  // Only one point's policy settings are needed to describe fixed settings.
  // The complete immutable workload and every per-job input stay in the snapshot.
  const fixed: Snapshot =
    snapshot.module === 'cpu'
      ? { ...snapshot, inputs: snapshot.inputs.slice(0, sweep.policyCount) }
      : { ...snapshot, inputs: snapshot.inputs.slice(0, sweep.policyCount) };
  return (
    <section aria-label="Parameter sweep results" className="space-y-6">
      <p>
        {comparison.status === 'success'
          ? 'Complete sweep: all configured jobs succeeded.'
          : 'Incomplete sweep: the curves include only available engine results. Failed, cancelled and not-run points remain gaps.'}
      </p>
      <p>
        Results apply to this configured synthetic workload. Smaller quantums,
        lower overhead, or more frames do not universally improve every metric.
        FIFO can exhibit Belady’s anomaly. All CPU times are simulated ticks;
        these results do not measure implementation runtime.
      </p>
      <ComparisonTable
        caption={
          cpu ? 'CPU parameter sweep results' : 'Memory parameter sweep results'
        }
        columns={columns}
        rows={comparison.rows}
        rowKey={(row) => row.jobId ?? `${row.value}:${row.policy}`}
        rowHeader="algorithm"
        emptyMessage="No sweep jobs were supplied."
      />
      {cpu && (
        <Select
          label="Sweep chart metric"
          value={metric}
          onChange={(event) => {
            const value = event.target.value;
            if (
              value === 'waiting' ||
              value === 'response' ||
              value === 'utilization'
            )
              setMetric(value);
          }}
        >
          <option value="waiting">Mean waiting time</option>
          <option value="response">Mean response time</option>
          <option value="utilization">CPU utilization</option>
        </Select>
      )}
      <ParameterSweepChart<SweepPoint>
        title={`${title} by ${parameter.label.toLowerCase()}`}
        data={points}
        rowKey={(point) => String(point.value)}
        x={(point) => point.value}
        series={policies.map((policy) => ({
          id: policy.policy,
          name: policy.label,
          value: (point) =>
            sweepMetric(
              point.rows.find((row) => row.policy === policy.policy),
              cpu,
              metric,
            ),
        }))}
        xDomain={[sweep.values[0], sweep.values[sweep.values.length - 1]]}
        xTicks={sweep.values}
        yDomain={!cpu || metric === 'utilization' ? [0, 1] : undefined}
        xAxis={{
          label: parameter.label,
          unit: parameter.unit,
          format: 'count',
        }}
        yAxis={{
          label: title,
          format: !cpu || metric === 'utilization' ? 'percentage' : 'ticks',
          unit: !cpu || metric === 'utilization' ? '%' : 'simulated ticks',
        }}
      />
      <p className="text-label text-secondary">
        Only supplied parameter values are measured. Connecting segments are
        visual guides, not measurements between points; missing results are not
        connected.
      </p>
      <ComparisonSnapshot snapshot={fixed} sweptParameter={sweep.parameter} />
    </section>
  );
}

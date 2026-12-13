import { parameters } from '../experiments/sweep';
import type { Comparison, Row } from '../experiments/store';
import { inspectRecord } from '../saved/records';
import type { SavedRecord } from '../saved/records';
import type { CpuWorkload, MemoryWorkload } from '../types/generated/inputs';

export const EXPORT_FORMAT_VERSION = 1;
type JobInput =
  Omit<CpuWorkload, 'processes'> | Omit<MemoryWorkload, 'references'>;
export type ExperimentExport = {
  exportFormatVersion: 1;
  exportedAt: string;
  name?: string;
  module: 'cpu' | 'memory';
  experimentType: 'single' | 'sweep';
  inputMode: 'manual' | 'generated';
  engineVersion: null;
  configuration: SavedRecord['configuration'];
  status: Comparison['status'];
  workload: Pick<CpuWorkload, 'processes'> | Pick<MemoryWorkload, 'references'>;
  generation?: {
    config: object;
    generatorVersion: string;
    presetVersion?: string;
    pattern?: string;
  };
  sweep?: NonNullable<Comparison['snapshot']['sweep']>;
  jobs: { input: JobInput; result: Row }[];
};
export function exportSnapshot(
  comparison: Comparison,
  name = '',
  now = new Date(),
): ExperimentExport {
  const exportedAt = now.toISOString();
  if (!comparison.configuration)
    throw new Error(
      'Export is unavailable: this snapshot has no captured configuration.',
    );
  const { snapshot, rows, status } = comparison;
  const trimmed = name.trim();
  const record = {
    formatVersion: 1,
    id: 'export',
    name: trimmed || 'Unnamed experiment',
    createdAt: exportedAt,
    updatedAt: exportedAt,
    module: snapshot.module,
    experimentType: snapshot.sweep ? 'sweep' : 'single',
    inputMode: snapshot.provenance ? 'generated' : 'manual',
    engineVersion: null,
    configuration: comparison.configuration,
    comparison: { snapshot, rows, status },
  };
  const checked = inspectRecord(record);
  if (!checked.record)
    throw new Error(
      `Cannot export unsupported or nonfinite experiment data. ${checked.error}`,
    );
  const first = snapshot.inputs[0];
  const generated = snapshot.provenance?.workload;
  // Shared input is written once, including original order and exact identifiers.
  // Per-job inputs carry only policy settings and the swept/fixed parameter.
  return structuredClone({
    exportFormatVersion: EXPORT_FORMAT_VERSION,
    exportedAt,
    ...(trimmed ? { name: trimmed } : {}),
    module: snapshot.module,
    experimentType: record.experimentType,
    inputMode: record.inputMode,
    engineVersion: null,
    configuration: comparison.configuration,
    status,
    workload:
      'processes' in first
        ? { processes: first.processes }
        : { references: first.references },
    ...(generated
      ? {
          generation: {
            config: generated.config,
            generatorVersion: generated.generatorVersion,
            ...('presetVersion' in generated
              ? { presetVersion: generated.presetVersion }
              : {}),
            ...('pattern' in generated ? { pattern: generated.pattern } : {}),
          },
        }
      : {}),
    ...(snapshot.sweep ? { sweep: snapshot.sweep } : {}),
    jobs: snapshot.inputs.map((input, index) => ({
      input:
        'processes' in input
          ? {
              algorithm: input.algorithm,
              contextSwitchOverhead: input.contextSwitchOverhead,
            }
          : { algorithm: input.algorithm, frameCount: input.frameCount },
      result: rows[index],
    })),
  } as ExperimentExport);
}
export function serializeJson(data: ExperimentExport): string {
  if (data.exportFormatVersion !== EXPORT_FORMAT_VERSION)
    throw new Error('Unsupported export format version.');
  return (
    JSON.stringify(
      data,
      (_key, value: unknown) => {
        if (typeof value === 'number' && !Number.isFinite(value))
          throw new Error('Cannot export nonfinite numeric data.');
        return value;
      },
      2,
    ) + '\n'
  );
}

type Cell = string | number | null | undefined;
// Apply spreadsheet protection only to text. Numeric metric cells stay numeric.
export function csvCell(value: Cell): string {
  if (value === undefined || value === null) return '';
  if (typeof value === 'number') {
    if (!Number.isFinite(value))
      throw new Error('Cannot export nonfinite numeric data.');
    const text = String(value);
    if (!/[eE]/.test(text)) return text;
    const [coefficient, power] = text.toLowerCase().split('e');
    const sign = coefficient.startsWith('-') ? '-' : '';
    const [whole, fraction = ''] = coefficient.replace('-', '').split('.');
    const digits = whole + fraction;
    const point = whole.length + Number(power);
    return (
      sign +
      (point <= 0
        ? `0.${'0'.repeat(-point)}${digits}`
        : point >= digits.length
          ? digits + '0'.repeat(point - digits.length)
          : `${digits.slice(0, point)}.${digits.slice(point)}`)
    );
  }
  let start = 0;
  while (
    start < value.length &&
    (value.charCodeAt(start) <= 32 || /\s/u.test(value[start]))
  )
    start++;
  const safe =
    /^[=+@-]/.test(value.slice(start)) || /^[\t\r\n]/u.test(value)
      ? `'${value}`
      : value;
  return /[",\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}
const commonHeaders = [
  'module',
  'experiment_type',
  'name',
  'experiment_status',
  'policy',
  'job_status',
  'error',
  'sweep_parameter',
  'sweep_value',
  'sweep_unit',
  'workload_size',
  'workload_source',
  'generator',
  'seed',
  'generator_version',
  'preset_version',
  'engine_version',
];
const cpuHeaders = [
  'context_switch_overhead_ticks',
  'round_robin_quantum_ticks',
  'mlfq_queue_quantums_ticks',
  'mlfq_boost_interval_ticks',
  'completed_processes',
  'total_duration_ticks',
  'busy_time_ticks',
  'idle_time_ticks',
  'context_switch_count',
  'context_switch_time_ticks',
  'mean_waiting_ticks',
  'p50_waiting_ticks',
  'p95_waiting_ticks',
  'mean_turnaround_ticks',
  'p50_turnaround_ticks',
  'p95_turnaround_ticks',
  'mean_response_ticks',
  'p50_response_ticks',
  'p95_response_ticks',
  'cpu_utilization_fraction',
  'throughput_processes_per_tick',
];
const memoryHeaders = [
  'frame_count',
  'processed_references',
  'hits',
  'faults',
  'evictions',
  'hit_rate_fraction',
  'fault_rate_fraction',
];
export function serializeCsv(data: ExperimentExport): string {
  if (data.exportFormatVersion !== EXPORT_FORMAT_VERSION)
    throw new Error('Unsupported export format version.');
  const cpu = data.module === 'cpu';
  const config = data.generation?.config;
  const generator =
    config && 'preset' in config
      ? String(config.preset)
      : config && 'type' in config
        ? String(config.type)
        : (data.generation?.pattern ?? (config ? 'uniform' : undefined));
  const seed = config && 'seed' in config ? (config.seed as number) : undefined;
  const workloadSize =
    'processes' in data.workload
      ? data.workload.processes.length
      : data.workload.references.length;
  const lines: Cell[][] = [
    [...commonHeaders, ...(cpu ? cpuHeaders : memoryHeaders)],
  ];
  for (const { input, result: row } of data.jobs) {
    const cells: Cell[] = [
      data.module,
      data.experimentType,
      data.name,
      data.status,
      row.policy,
      row.status,
      row.error,
      data.sweep?.parameter,
      row.value,
      data.sweep ? parameters[data.sweep.parameter].unit : undefined,
      workloadSize,
      data.inputMode,
      generator,
      seed,
      data.generation?.generatorVersion,
      data.generation?.presetVersion,
      data.engineVersion,
    ];
    if (cpu && 'contextSwitchOverhead' in input) {
      const a = input.algorithm;
      const m = row.status === 'completed' ? row.cpu : undefined;
      cells.push(
        input.contextSwitchOverhead,
        a.type === 'roundRobin' ? a.timeQuantum : undefined,
        a.type === 'mlfq' ? a.timeQuantums.join(';') : undefined,
        a.type === 'mlfq' ? a.priorityBoostInterval : undefined,
        m?.completedProcesses,
        m?.totalDuration,
        m?.busyTime,
        m?.idleTime,
        m?.contextSwitchCount,
        m?.contextSwitchTime,
        m?.waiting.mean,
        m?.waiting.p50,
        m?.waiting.p95,
        m?.turnaround.mean,
        m?.turnaround.p50,
        m?.turnaround.p95,
        m?.response.mean,
        m?.response.p50,
        m?.response.p95,
        m?.cpuUtilization,
        m?.throughput,
      );
    } else if (!cpu && 'frameCount' in input) {
      const m = row.status === 'completed' ? row.memory : undefined;
      cells.push(
        input.frameCount,
        m?.processedReferences,
        m?.hits,
        m?.faults,
        m?.evictions,
        m?.hitRate,
        m?.faultRate,
      );
    } else throw new Error('Unsupported job input for this export module.');
    lines.push(cells);
  }
  return lines.map((line) => line.map(csvCell).join(',')).join('\r\n') + '\r\n';
}

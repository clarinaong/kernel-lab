import type { Comparison } from '../experiments/store';
import { cpuPolicies } from '../experiments/store';
import { policies } from '../memory/draft';
import { parseSweep, MAX_SWEEP_JOBS } from '../experiments/sweep';
import type { SweepDraft } from '../experiments/sweep';
import type {
  CpuGeneratorDraft,
  MemoryGeneratorDraft,
} from '../experiments/generation';
import type { createExperimentStore } from '../experiments/store';

export const RECORD_FORMAT_VERSION = 1;
export type SavedRecord = {
  formatVersion: 1;
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
  module: 'cpu' | 'memory';
  experimentType: 'single' | 'sweep';
  inputMode: 'manual' | 'generated';
  engineVersion: null;
  configuration: {
    selected: string[];
    sweep: SweepDraft;
    settings: {
      quantum: string;
      quantums: string;
      boost: string;
      overhead: string;
      frames: string;
    };
    generator: CpuGeneratorDraft | MemoryGeneratorDraft;
  };
  comparison: Pick<Comparison, 'snapshot' | 'rows' | 'status'>;
};
type State = ReturnType<ReturnType<typeof createExperimentStore>['getState']>;
export function createSavedRecord(state: State, name: string): SavedRecord {
  name = name.trim();
  if (!name || name.length > 200)
    throw new Error('Enter a name from 1 to 200 characters.');
  const config = state[state.module];
  const comparison = config.comparison;
  if (
    !comparison ||
    !['success', 'cancelled', 'partial failure'].includes(comparison.status)
  )
    throw new Error('Wait for the experiment to finish before saving.');
  const timestamp = new Date().toISOString();
  const record: SavedRecord = structuredClone({
    formatVersion: RECORD_FORMAT_VERSION,
    id: crypto.randomUUID(),
    name,
    createdAt: timestamp,
    updatedAt: timestamp,
    module: state.module,
    experimentType: config.experimentMode,
    inputMode: config.inputMode,
    // The worker currently exposes no engine build/version identifier.
    engineVersion: null,
    configuration: {
      selected: config.selected,
      sweep: config.sweep,
      generator: config.generator,
      settings: {
        quantum: state.cpu.draft.quantum,
        quantums: state.cpu.draft.quantums,
        boost: state.cpu.draft.boost,
        overhead: state.cpu.draft.overhead,
        frames: state.memory.draft.frames,
      },
    },
    comparison: {
      snapshot: comparison.snapshot,
      rows: comparison.rows,
      status: comparison.status,
    },
  });
  const checked = inspectRecord(record);
  if (!checked.record) throw new Error(checked.error);
  return record;
}

type Check = (value: unknown) => boolean;
const text: Check = (v) => typeof v === 'string' && v.length <= 2_000_000;
const short: Check = (v) => typeof v === 'string' && v.length <= 1000;
const integer: Check = (v) =>
  typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
const metric: Check = (v) =>
  typeof v === 'number' &&
  Number.isFinite(v) &&
  v >= 0 &&
  v <= Number.MAX_SAFE_INTEGER;
const rate: Check = (v) => metric(v) && (v as number) <= 1;
const nullable =
  (check: Check): Check =>
  (v) =>
    v === null || check(v);
const one =
  (...values: unknown[]): Check =>
  (v) =>
    values.includes(v);
const array =
  (check: Check, max: number): Check =>
  (v) => {
    if (!Array.isArray(v) || v.length > max) return false;
    for (let index = 0; index < v.length; index++) {
      if (!Object.hasOwn(v, index) || !check(v[index])) return false;
    }
    return true;
  };
function obj(
  required: Record<string, Check>,
  optional: Record<string, Check> = {},
): Check {
  return (v) =>
    !!v &&
    typeof v === 'object' &&
    !Array.isArray(v) &&
    Object.entries(required).every(
      ([k, check]) =>
        Object.hasOwn(v, k) && check((v as Record<string, unknown>)[k]),
    ) &&
    Object.entries(v).every(
      ([k, value]) =>
        Object.hasOwn(required, k) ||
        (Object.hasOwn(optional, k) &&
          (value === undefined || optional[k](value))),
    );
}
const union =
  (...checks: Check[]): Check =>
  (v) =>
    checks.some((check) => check(v));
const cpuPolicy = one(...cpuPolicies.map((p) => p.value));
const memoryPolicy = one(...policies.map((p) => p.value));
const algorithm = union(
  obj({ type: one('fcfs', 'sjf', 'srtf', 'fifo', 'lru', 'optimal', 'clock') }),
  obj({ type: one('roundRobin'), timeQuantum: integer }),
  obj({
    type: one('mlfq'),
    timeQuantums: array(integer, 64),
    priorityBoostInterval: nullable(integer),
  }),
);
const processes = array(
  obj({ id: short, arrivalTime: integer, cpuBurst: integer }),
  10_000,
);
const references = array(integer, 100_000);
const cpuInput = obj({ algorithm, processes, contextSwitchOverhead: integer });
const memoryInput = obj({ algorithm, references, frameCount: integer });
const latency = obj({
  mean: nullable(metric),
  p50: nullable(metric),
  p95: nullable(metric),
});
const cpuMetrics = obj({
  completedProcesses: integer,
  totalDuration: integer,
  busyTime: integer,
  idleTime: integer,
  contextSwitchTime: integer,
  contextSwitchCount: integer,
  cpuUtilization: rate,
  throughput: metric,
  waiting: latency,
  response: latency,
  turnaround: latency,
});
const memoryMetrics = obj({
  processedReferences: integer,
  hits: integer,
  faults: integer,
  evictions: integer,
  hitRate: rate,
  faultRate: rate,
});
const sweepDraft = obj({
  parameter: one('overhead', 'quantum', 'frames'),
  start: short,
  end: short,
  step: short,
});
const cpuGenerator = obj({
  kind: one(
    'uniform',
    'cpuBoundBatch',
    'mixedBurstLengths',
    'shortJobHeavy',
    'longJobHeavy',
    'burstyArrivals',
  ),
  seed: short,
  processCount: short,
  maxArrivalTime: short,
  minCpuBurst: short,
  maxCpuBurst: short,
});
const memoryGenerator = obj({
  kind: one('uniform', 'sequential', 'repeated', 'localityHeavy'),
  seed: short,
  referenceCount: short,
  pageCount: short,
  startingPage: short,
  pattern: text,
  workingSetSize: short,
  phaseLength: short,
  hotAccessPercentage: short,
});
const cpuConfig = union(
  obj({
    seed: integer,
    processCount: integer,
    maxArrivalTime: integer,
    minCpuBurst: integer,
    maxCpuBurst: integer,
  }),
  obj({
    preset: one(
      'cpuBoundBatch',
      'mixedBurstLengths',
      'shortJobHeavy',
      'longJobHeavy',
      'burstyArrivals',
    ),
    seed: integer,
    processCount: integer,
  }),
);
const memoryConfig = union(
  obj({ seed: integer, referenceCount: integer, pageCount: integer }),
  obj({
    type: one('sequential'),
    referenceCount: integer,
    pageCount: integer,
    startingPage: integer,
  }),
  obj({ type: one('repeated'), referenceCount: integer, pattern: references }),
  obj({
    seed: integer,
    referenceCount: integer,
    pageCount: integer,
    workingSetSize: integer,
    phaseLength: integer,
    hotAccessPercentage: integer,
  }),
);
const provenance = union(
  obj({
    module: one('cpu'),
    workload: obj(
      { config: cpuConfig, generatorVersion: short, processes },
      { presetVersion: short },
    ),
  }),
  obj({
    module: one('memory'),
    workload: obj(
      { config: memoryConfig, generatorVersion: short, references },
      { pattern: one('localityHeavy') },
    ),
  }),
);
const snapshotShape = obj(
  {
    module: one('cpu', 'memory'),
    inputs: array(union(cpuInput, memoryInput), MAX_SWEEP_JOBS),
  },
  {
    provenance,
    sweep: obj({
      parameter: one('overhead', 'quantum', 'frames'),
      values: array(integer, 32),
      policyCount: integer,
      jobCount: integer,
    }),
  },
);
const rowShape = obj(
  {
    policy: union(cpuPolicy, memoryPolicy),
    label: short,
    status: one('completed', 'failed', 'cancelled', 'not run'),
  },
  {
    jobId: short,
    value: integer,
    error: text,
    cpu: cpuMetrics,
    memory: memoryMetrics,
  },
);
const timestamp: Check = (v) =>
  typeof v === 'string' &&
  /^\d{4}-\d\d-\d\dT/.test(v) &&
  Number.isFinite(Date.parse(v)) &&
  new Date(v).toISOString() === v;
const recordShape = obj({
  formatVersion: one(1),
  id: short,
  name: short,
  createdAt: timestamp,
  updatedAt: timestamp,
  module: one('cpu', 'memory'),
  experimentType: one('single', 'sweep'),
  inputMode: one('manual', 'generated'),
  engineVersion: one(null),
  configuration: obj({
    selected: array(union(cpuPolicy, memoryPolicy), 5),
    sweep: sweepDraft,
    settings: obj({
      quantum: short,
      quantums: text,
      boost: short,
      overhead: short,
      frames: short,
    }),
    generator: union(cpuGenerator, memoryGenerator),
  }),
  comparison: obj({
    snapshot: snapshotShape,
    rows: array(rowShape, MAX_SWEEP_JOBS),
    status: one('success', 'cancelled', 'partial failure'),
  }),
});
export function inspectRecord(value: unknown): {
  record?: SavedRecord;
  error?: string;
} {
  if (
    value &&
    typeof value === 'object' &&
    'formatVersion' in value &&
    value.formatVersion !== RECORD_FORMAT_VERSION
  )
    return {
      error:
        'Unsupported saved-record format version. This record can be deleted.',
    };
  if (!recordShape(value))
    return {
      error:
        'Corrupt or oversized record: structure, numeric bounds, or current workload/job limits are unsupported.',
    };
  const r = value as SavedRecord;
  const fail = () => ({
    error:
      'Corrupt or no-longer-supported experiment configuration or results.',
  });
  const { snapshot, rows, status } = r.comparison;
  if (
    !r.id ||
    !r.name.trim() ||
    r.name.length > 200 ||
    r.name !== r.name.trim() ||
    r.updatedAt < r.createdAt ||
    r.module !== snapshot.module ||
    !snapshot.inputs.length ||
    rows.length !== snapshot.inputs.length ||
    (r.inputMode === 'generated') !== !!snapshot.provenance ||
    (snapshot.provenance && snapshot.provenance.module !== r.module) ||
    !(r.module === 'cpu' ? cpuGenerator : memoryGenerator)(
      r.configuration.generator,
    )
  )
    return fail();
  const supported = r.module === 'cpu' ? cpuPolicies : policies;
  const selected = r.configuration.selected;
  if (
    (!selected.length && snapshot.sweep?.parameter !== 'quantum') ||
    new Set(selected).size !== selected.length ||
    selected.some((p) => !supported.some((s) => s.value === p))
  )
    return fail();
  const effective =
    snapshot.sweep?.parameter === 'quantum'
      ? ['roundRobin']
      : supported.filter((p) => selected.includes(p.value)).map((p) => p.value);
  if (r.experimentType === 'sweep') {
    const plan = parseSweep(r.configuration.sweep, effective.length).plan;
    if (
      !plan ||
      JSON.stringify(plan) !== JSON.stringify(snapshot.sweep) ||
      plan.jobCount !== rows.length ||
      (r.module === 'memory') !== (plan.parameter === 'frames')
    )
      return fail();
  } else if (
    snapshot.sweep ||
    rows.length !== effective.length ||
    effective.length < 2
  )
    return fail();
  const first = snapshot.inputs[0];
  const shared = 'processes' in first ? first.processes : first.references;
  const sameWorkload = new Set<unknown>([shared]);
  for (let index = 0; index < rows.length; index++) {
    const input = snapshot.inputs[index];
    const row = rows[index];
    if (
      !(r.module === 'cpu' ? cpuInput : memoryInput)(input) ||
      !supported.some((p) => p.value === input.algorithm.type) ||
      input.algorithm.type !== effective[index % effective.length] ||
      row.policy !== input.algorithm.type ||
      row.label !== supported.find((p) => p.value === row.policy)?.label ||
      (row.status === 'completed') !==
        !!(r.module === 'cpu' ? row.cpu : row.memory) ||
      (r.module === 'cpu' ? !!row.memory : !!row.cpu) ||
      (row.status !== 'completed' && (row.cpu || row.memory))
    )
      return fail();
    if (row.status === 'failed' ? !row.error?.trim() : row.error !== undefined)
      return fail();
    const workload = 'processes' in input ? input.processes : input.references;
    if (!sameWorkload.has(workload)) {
      if (JSON.stringify(shared) !== JSON.stringify(workload)) return fail();
      sameWorkload.add(workload);
    }
    const sweep = snapshot.sweep;
    if (sweep) {
      const point = sweep.values[Math.floor(index / effective.length)];
      const actual =
        'frameCount' in input
          ? input.frameCount
          : sweep.parameter === 'overhead'
            ? input.contextSwitchOverhead
            : input.algorithm.type === 'roundRobin'
              ? input.algorithm.timeQuantum
              : undefined;
      if (
        row.value !== point ||
        actual !== point ||
        row.jobId !== `${point}:${row.policy}`
      )
        return fail();
    } else if (row.value !== undefined || row.jobId !== undefined)
      return fail();
    // Only the sweep field and policy may differ from the first point.
    const base = snapshot.inputs[index % effective.length];
    if ('processes' in input && 'processes' in base) {
      if (
        (sweep?.parameter !== 'overhead' &&
          input.contextSwitchOverhead !== base.contextSwitchOverhead) ||
        (sweep?.parameter !== 'quantum' &&
          JSON.stringify(input.algorithm) !== JSON.stringify(base.algorithm))
      )
        return fail();
    } else if (
      'frameCount' in input &&
      'frameCount' in base &&
      !sweep &&
      input.frameCount !== base.frameCount
    )
      return fail();
  }
  if (
    (status === 'success') !==
    rows.every((row) => row.status === 'completed')
  ) {
    // Cancellation can arrive just after the last completed job.
    if (!(
      status === 'cancelled' && rows.every((row) => row.status === 'completed')
    ))
      return fail();
  }
  if (snapshot.provenance) {
    const generated = snapshot.provenance.workload;
    if (
      JSON.stringify(shared) !==
      JSON.stringify(
        'processes' in generated ? generated.processes : generated.references,
      )
    )
      return fail();
  }
  return { record: r };
}

import { captureConfiguration } from './configuration';
import type { SavedRecord } from '../saved/records';
import { initialSweep, parseSweep } from './sweep';
import type { SweepDraft, SweepPlan } from './sweep';
import type { ExecutionProgress } from '../types/generated/inputs';
import {
  initialCpuGenerator,
  initialMemoryGenerator,
  parseCpuGenerator,
  parseMemoryGenerator,
  executeGeneration,
  generationFields,
} from './generation';
import type {
  CpuGeneratorDraft,
  MemoryGeneratorDraft,
  Materialized,
  GenerationClient,
  Fields,
} from './generation';
import { createStore } from 'zustand/vanilla';
import {
  initialDraft as cpuDraft,
  parseDraft as parseCpu,
  validationFields as cpuValidationFields,
} from '../cpu/draft';
import type { CpuDraft, Policy } from '../cpu/draft';
import {
  initialDraft as memoryDraft,
  parseDraft as parseMemory,
  policies as memoryPolicies,
} from '../memory/draft';
import type { MemoryDraft } from '../memory/draft';
import type {
  AggregateMetrics,
  CpuWorkload,
  MemoryWorkload,
  MemoryMetrics,
} from '../types/generated/inputs';
import type { ValidationWorkerClient } from '../validation/client';

export const cpuPolicies: { value: Policy; label: string }[] = [
  { value: 'fcfs', label: 'FCFS' },
  { value: 'sjf', label: 'SJF' },
  { value: 'srtf', label: 'SRTF' },
  { value: 'roundRobin', label: 'Round Robin' },
  { value: 'mlfq', label: 'MLFQ' },
];
export type Module = 'cpu' | 'memory';
type PolicyName = Policy | MemoryDraft['policy'];
export type Row = {
  jobId?: string;
  value?: number;
  policy: PolicyName;
  label: string;
  status:
    'queued' | 'running' | 'completed' | 'failed' | 'cancelled' | 'not run';
  error?: string;
  cpu?: AggregateMetrics;
  memory?: MemoryMetrics;
};
export type Snapshot = { provenance?: Materialized; sweep?: SweepPlan } & (
  | { module: 'cpu'; inputs: CpuWorkload[] }
  | { module: 'memory'; inputs: MemoryWorkload[] }
);
export type Comparison = {
  id: string;
  revision: number;
  snapshot: Snapshot;
  rows: Row[];
  status:
    'running' | 'cancelling' | 'cancelled' | 'success' | 'partial failure';
  progress?: ExecutionProgress;
  activeJob?: string;
  saved?: { name: string; timestamp: string };
  configuration?: SavedRecord['configuration'];
};
type Configuration<D, G> = {
  experimentMode: 'single' | 'sweep';
  sweep: SweepDraft;
  inputMode: 'manual' | 'generated';
  generator: G;
  generationRevision: number;
  materialized?: Materialized;
  generationFields: Fields;
  generationError?: string;
  draft: D;
  selected: PolicyName[];
  revision: number;
  comparison?: Comparison;
  error?: string;
};
type State = {
  module: Module;
  cpu: Configuration<CpuDraft, CpuGeneratorDraft>;
  memory: Configuration<MemoryDraft, MemoryGeneratorDraft>;
  busy: boolean;
  generationRun?: { module: Module; id: string; revision: number };
  restore: (record: SavedRecord) => void;
  setExperimentMode: (mode: 'single' | 'sweep') => void;
  editSweep: (draft: SweepDraft) => void;
  setInputMode: (mode: 'manual' | 'generated') => void;
  editCpuGenerator: (draft: CpuGeneratorDraft) => void;
  editMemoryGenerator: (draft: MemoryGeneratorDraft) => void;
  generate: (client: GenerationClient) => Promise<void>;
  switchModule: (module: Module) => void;
  editCpu: (draft: CpuDraft) => void;
  editMemory: (draft: MemoryDraft) => void;
  select: (module: Module, selected: PolicyName[]) => void;
  run: (
    client: Pick<
      ValidationWorkerClient,
      'executeCpu' | 'executeMemory' | 'cancelExecutions'
    >,
  ) => Promise<void>;
  cancel: () => Promise<void>;
  abandon: () => void;
};

// Inputs contain only plain arrays, objects, strings and numbers. Freeze the
// materialized snapshot recursively so no algorithm can alter a later job's input.
function freeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  }
  return value;
}
// Compare persisted plain data without serializing a large shared workload once
// for every sweep job. A pair of shared arrays/objects is traversed only once.
function sameSnapshot(left: Snapshot, right: Snapshot): boolean {
  const visited = new WeakMap<object, WeakSet<object>>();
  function equal(a: unknown, b: unknown): boolean {
    if (Object.is(a, b)) return true;
    if (!a || !b || typeof a !== 'object' || typeof b !== 'object')
      return false;
    if (visited.get(a)?.has(b)) return true;
    const matches = visited.get(a) ?? new WeakSet<object>();
    matches.add(b);
    visited.set(a, matches);
    if (Array.isArray(a) || Array.isArray(b)) {
      if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length)
        return false;
      for (let index = 0; index < a.length; index++)
        if (!equal(a[index], b[index])) return false;
      return true;
    }
    const entries = Object.entries(a).filter(
      ([, value]) => value !== undefined,
    );
    const other = b as Record<string, unknown>;
    return (
      entries.length ===
        Object.values(b).filter((value) => value !== undefined).length &&
      entries.every(
        ([key, value]) => Object.hasOwn(b, key) && equal(value, other[key]),
      )
    );
  }
  return equal(left, right);
}
export const MAX_COMPARISON_JOBS = 5;
function comparisonSnapshot(state: State): Snapshot | string {
  const config = state[state.module];
  const quantumSweep =
    config.experimentMode === 'sweep' && config.sweep.parameter === 'quantum';
  const selected = quantumSweep ? ['roundRobin'] : config.selected;
  if (
    new Set(selected).size !== selected.length ||
    selected.some(
      (value) =>
        !(state.module === 'cpu' ? cpuPolicies : memoryPolicies).some(
          (policy) => policy.value === value,
        ),
    )
  )
    return 'Choose supported, distinct algorithms for this module.';
  if (selected.length > MAX_COMPARISON_JOBS)
    return 'Comparison job limit exceeded (at most 5 algorithms).';
  if (selected.length < (config.experimentMode === 'sweep' ? 1 : 2))
    return config.experimentMode === 'sweep'
      ? 'Select at least one algorithm.'
      : 'Select at least two algorithms.';
  const generated =
    config.inputMode === 'generated' ? config.materialized : undefined;
  if (
    config.inputMode === 'generated' &&
    (!generated || generated.module !== state.module)
  )
    return 'Generate the workload before comparing algorithms.';
  if (state.module === 'cpu') {
    const draft = {
      ...state.cpu.draft,
      ...(config.experimentMode === 'sweep' &&
      config.sweep.parameter === 'overhead'
        ? { overhead: '0' }
        : {}),
      ...(quantumSweep ? { quantum: '1' } : {}),
    };
    const shared = parseCpu({
      ...draft,
      policy: 'fcfs',
      processes: generated ? [] : draft.processes,
    });
    if (!shared.input) return Object.values(shared.errors).join(' ');
    if (generated?.module === 'cpu')
      shared.input.processes = generated.workload.processes;
    const inputs: CpuWorkload[] = [];
    for (const { value } of cpuPolicies) {
      if (!selected.includes(value)) continue;
      // Only policy settings are parsed here; shared processes and overhead
      // have already been parsed once in their original order.
      const settings = parseCpu({
        ...draft,
        processes: [],
        overhead: '0',
        policy: value,
      });
      if (!settings.input) return Object.values(settings.errors).join(' ');
      inputs.push({ ...shared.input, algorithm: settings.input.algorithm });
    }
    return freeze({ module: 'cpu', inputs, provenance: generated });
  }
  const shared = parseMemory({
    ...state.memory.draft,
    ...(config.experimentMode === 'sweep' ? { frames: '1' } : {}),
    references: generated ? '' : state.memory.draft.references,
  });
  if (!shared.input) return Object.values(shared.errors).join(' ');
  if (generated?.module === 'memory')
    shared.input.references = generated.workload.references;
  return freeze({
    provenance: generated,
    module: 'memory',
    inputs: memoryPolicies
      .filter(({ value }) => selected.includes(value))
      .map(({ value }) => ({ ...shared.input, algorithm: { type: value } })),
  });
}

function snapshot(state: State): Snapshot | string {
  const config = state[state.module];
  if (config.experimentMode === 'single') return comparisonSnapshot(state);
  if (
    (state.module === 'cpu' && config.sweep.parameter === 'frames') ||
    (state.module === 'memory' && config.sweep.parameter !== 'frames')
  )
    return 'Choose a supported sweep parameter for this module.';
  const parsed = parseSweep(
    config.sweep,
    config.sweep.parameter === 'quantum' ? 1 : config.selected.length,
  );
  if (!parsed.plan)
    return parsed.error ?? Object.values(parsed.fields).join(' ');
  const base = comparisonSnapshot(state);
  if (typeof base === 'string') return base;
  const sweep = parsed.plan;
  if (base.module === 'cpu')
    return freeze({
      ...base,
      sweep,
      inputs: sweep.values.flatMap((value) =>
        base.inputs.map((input) => ({
          ...input,
          ...(sweep.parameter === 'overhead'
            ? { contextSwitchOverhead: value }
            : {
                algorithm: { type: 'roundRobin' as const, timeQuantum: value },
              }),
        })),
      ),
    });
  return freeze({
    ...base,
    sweep,
    inputs: sweep.values.flatMap((value) =>
      base.inputs.map((input) => ({ ...input, frameCount: value })),
    ),
  });
}

export function createExperimentStore() {
  let generation = 0;
  let generationEpoch = 0;
  let activeId: string | undefined;
  let stopActive: (() => Promise<void>) | undefined;
  return createStore<State>((set, get) => ({
    module: 'cpu',
    cpu: {
      experimentMode: 'single',
      sweep: initialSweep('cpu'),
      draft: cpuDraft(),
      selected: ['fcfs', 'sjf'],
      revision: 0,
      inputMode: 'manual',
      generator: initialCpuGenerator(),
      generationRevision: 0,
      generationFields: {},
    },
    memory: {
      experimentMode: 'single',
      sweep: initialSweep('memory'),
      draft: memoryDraft(),
      selected: ['fifo', 'lru'],
      revision: 0,
      inputMode: 'manual',
      generator: initialMemoryGenerator(),
      generationRevision: 0,
      generationFields: {},
    },
    busy: false,
    restore(record) {
      const copy = structuredClone(record);
      const module = copy.module;
      const before = get();
      const first = copy.comparison.snapshot.inputs[0];
      const settings = copy.configuration.settings;
      const base = before[module];
      const config = {
        ...base,
        experimentMode: copy.experimentType,
        sweep: copy.configuration.sweep,
        selected: copy.configuration.selected as PolicyName[],
        inputMode: copy.inputMode,
        generator: copy.configuration.generator,
        materialized: copy.comparison.snapshot.provenance,
        generationFields: {},
        generationError: undefined,
        error: undefined,
        revision: base.revision + 1,
        generationRevision: base.generationRevision + 1,
        draft:
          'processes' in first
            ? {
                ...before.cpu.draft,
                quantum: settings.quantum,
                quantums: settings.quantums,
                boost: settings.boost,
                overhead: settings.overhead,
                processes: first.processes.map((process) => ({
                  key: crypto.randomUUID(),
                  id: process.id,
                  arrivalTime: String(process.arrivalTime),
                  cpuBurst: String(process.cpuBurst),
                })),
              }
            : {
                ...before.memory.draft,
                frames: settings.frames,
                references: first.references.join(', '),
              },
        comparison: {
          ...copy.comparison,
          configuration: freeze(copy.configuration),
          snapshot: freeze(copy.comparison.snapshot),
          id: crypto.randomUUID(),
          revision: base.revision + 1,
          saved: { name: copy.name, timestamp: copy.createdAt },
        },
      };
      const candidate = { ...before, module, [module]: config } as State;
      const rebuilt = snapshot(candidate);
      if (
        typeof rebuilt === 'string' ||
        !sameSnapshot(rebuilt, copy.comparison.snapshot)
      )
        throw new Error(
          'Saved configuration does not match its materialized workload and jobs.',
        );
      // Invalidate both execution and generation epochs before replacing results.
      get().abandon();
      set({
        module,
        [module]: config,
        busy: false,
        generationRun: undefined,
      } as Partial<State>);
    },
    switchModule(module) {
      const current = get();
      if (current.module === module) return;
      void stopActive?.();
      generation++;
      generationEpoch++;
      const previous = current[current.module];
      set({
        module,
        generationRun: undefined,
        [current.module]: {
          ...previous,
          comparison:
            previous.comparison?.status === 'running' ||
            previous.comparison?.status === 'cancelling'
              ? undefined
              : previous.comparison,
        },
      });
    },
    editCpu(draft) {
      void stopActive?.();
      const config = get().cpu;
      if (get().module === 'cpu') generation++;
      set({
        cpu: {
          ...config,
          draft,
          revision: config.revision + 1,
          comparison: undefined,
          error: undefined,
        },
      });
    },
    editMemory(draft) {
      void stopActive?.();
      const config = get().memory;
      if (get().module === 'memory') generation++;
      set({
        memory: {
          ...config,
          draft,
          revision: config.revision + 1,
          comparison: undefined,
          error: undefined,
        },
      });
    },
    select(module, selected) {
      void stopActive?.();
      const config = get()[module];
      if (get().module === module) generation++;
      set({
        [module]: {
          ...config,
          selected,
          revision: config.revision + 1,
          comparison: undefined,
          error: undefined,
        },
      });
    },
    setExperimentMode(experimentMode) {
      const module = get().module;
      const config = get()[module];
      if (config.experimentMode === experimentMode) return;
      void stopActive?.();
      generation++;
      set({
        [module]: {
          ...get()[module],
          experimentMode,
          revision: config.revision + 1,
          comparison: undefined,
          error: undefined,
        },
      });
    },
    editSweep(sweep) {
      const module = get().module;
      const config = get()[module];
      void stopActive?.();
      generation++;
      set({
        [module]: {
          ...get()[module],
          sweep,
          revision: config.revision + 1,
          comparison: undefined,
          error: undefined,
        },
      });
    },
    setInputMode(inputMode) {
      const module = get().module;
      const config = get()[module];
      if (config.inputMode === inputMode) return;
      void stopActive?.();
      generation++;
      generationEpoch++;
      set({
        generationRun: undefined,
        [module]: {
          ...config,
          inputMode,
          revision: config.revision + 1,
          comparison: undefined,
          error: undefined,
        },
      });
    },
    editCpuGenerator(generator) {
      void stopActive?.();
      generationEpoch++;
      if (get().module === 'cpu') generation++;
      const config = get().cpu;
      set({
        generationRun: undefined,
        cpu: {
          ...config,
          generator,
          generationRevision: config.generationRevision + 1,
          revision: config.revision + 1,
          materialized: undefined,
          comparison: undefined,
          generationFields: {},
          generationError: undefined,
          error: undefined,
        },
      });
    },
    editMemoryGenerator(generator) {
      void stopActive?.();
      generationEpoch++;
      if (get().module === 'memory') generation++;
      const config = get().memory;
      set({
        generationRun: undefined,
        memory: {
          ...config,
          generator,
          generationRevision: config.generationRevision + 1,
          revision: config.revision + 1,
          materialized: undefined,
          comparison: undefined,
          generationFields: {},
          generationError: undefined,
          error: undefined,
        },
      });
    },
    async generate(client) {
      if (get().busy) return;
      const state = get();
      const module = state.module;
      const config = state[module];
      if (config.inputMode !== 'generated') return;
      const parsed =
        module === 'cpu'
          ? parseCpuGenerator(state.cpu.generator)
          : parseMemoryGenerator(state.memory.generator);
      if (!parsed.job) {
        set({
          [module]: {
            ...config,
            generationFields: parsed.fields,
            generationError: 'Check generation settings.',
          },
        });
        return;
      }
      const token = ++generationEpoch;
      const id = crypto.randomUUID();
      activeId = id;
      const revision = config.generationRevision;
      set({
        busy: true,
        generationRun: { module, id, revision },
        [module]: {
          ...config,
          materialized: undefined,
          comparison: undefined,
          generationFields: {},
          generationError: undefined,
          error: undefined,
        },
      });
      const current = () =>
        token === generationEpoch &&
        get().module === module &&
        get()[module].inputMode === 'generated' &&
        get()[module].generationRevision === revision &&
        get().generationRun?.id === id;
      try {
        const response = await executeGeneration(client, parsed.job);
        if (!current()) return;
        if (response.status === 'completed') {
          const workload = response.result;
          const materialized: Materialized =
            'processes' in workload
              ? { module: 'cpu', workload }
              : { module: 'memory', workload };
          if (materialized.module !== module)
            throw new Error('Unexpected workload module.');
          set({
            [module]: { ...get()[module], materialized: freeze(materialized) },
          });
        } else {
          const error = response.error;
          const fields =
            response.status === 'failed' &&
            'type' in error &&
            error.type === 'invalidConfiguration'
              ? generationFields(error.errors)
              : response.status === 'failed' &&
                  'type' in error &&
                  error.type === 'invalidProcesses'
                ? {
                    '/maxCpuBurst': Object.values(
                      cpuValidationFields(error.errors),
                    ).join(' '),
                  }
                : {};
          set({
            [module]: {
              ...get()[module],
              generationFields: fields,
              generationError:
                response.status === 'malformed'
                  ? response.error.message
                  : Object.keys(fields).length
                    ? 'Check generation settings.'
                    : `Generation failed: ${response.error.type}`,
            },
          });
        }
      } catch (error) {
        if (current())
          set({
            [module]: {
              ...get()[module],
              generationError: `Worker failure: ${error instanceof Error ? error.message : String(error)}`,
            },
          });
      } finally {
        if (activeId === id) {
          activeId = undefined;
          set({ busy: false, generationRun: undefined });
        }
      }
    },
    async cancel() {
      await stopActive?.();
    },
    abandon() {
      void stopActive?.();
      stopActive = undefined;
      generation++;
      generationEpoch++;
      activeId = undefined;
      const state = get();
      set({
        busy: false,
        generationRun: undefined,
        [state.module]: {
          ...state[state.module],
          comparison:
            state[state.module].comparison?.status === 'running' ||
            state[state.module].comparison?.status === 'cancelling'
              ? undefined
              : state[state.module].comparison,
        },
      });
    },
    async run(client) {
      if (get().busy) return;
      const state = get();
      const module = state.module;
      const config = state[module];
      const workload = snapshot(state);
      if (typeof workload === 'string') {
        set({ [module]: { ...config, error: workload } });
        return;
      }
      const token = ++generation;
      const id = crypto.randomUUID();
      activeId = id;
      const revision = config.revision;
      const comparison: Comparison = {
        id,
        revision,
        snapshot: workload,
        configuration: freeze(captureConfiguration(state)),
        status: 'running',
        rows: workload.inputs.map((input, index) => ({
          ...(workload.sweep
            ? {
                value:
                  workload.sweep.values[
                    Math.floor(index / workload.sweep.policyCount)
                  ],
                jobId: `${workload.sweep.values[Math.floor(index / workload.sweep.policyCount)]}:${input.algorithm.type}`,
              }
            : {}),
          policy: input.algorithm.type,
          label: [...cpuPolicies, ...memoryPolicies].find(
            (p) => p.value === input.algorithm.type,
          )!.label,
          status: 'queued',
        })),
      };
      set({
        busy: true,
        [module]: { ...config, error: undefined, comparison },
      });
      const current = () =>
        generation === token &&
        get().module === module &&
        get()[module].revision === revision &&
        get()[module].comparison?.id === id &&
        comparison.status === 'running';
      const publish = () =>
        set({
          [module]: {
            ...get()[module],
            comparison: { ...comparison, rows: [...comparison.rows] },
          },
        });
      let cancellation: Promise<void> | undefined;
      stopActive = () => {
        if (cancellation) return cancellation;
        comparison.status = 'cancelling';
        if (get()[module].comparison?.id === id) publish();
        cancellation = client.cancelExecutions(id).then(() => {
          for (const row of comparison.rows) {
            if (row.status === 'running') row.status = 'cancelled';
            if (row.status === 'queued') row.status = 'not run';
          }
          comparison.status = 'cancelled';
          comparison.progress = undefined;
          if (get()[module].comparison?.id === id) publish();
          if (activeId === id) {
            activeId = undefined;
            stopActive = undefined;
            set({ busy: false });
          }
        });
        return cancellation;
      };
      try {
        for (let i = 0; i < workload.inputs.length; i++) {
          if (!current()) return;
          const row = comparison.rows[i];
          row.status = 'running';
          comparison.activeJob = row.jobId ?? row.policy;
          comparison.progress = undefined;
          publish();
          const control = {
            comparisonId: id,
            jobId: row.jobId ?? row.policy,
            onProgress: (progress: ExecutionProgress) => {
              if (
                current() &&
                comparison.activeJob === (row.jobId ?? row.policy)
              ) {
                comparison.progress = progress;
                publish();
              }
            },
          };
          try {
            const response =
              workload.module === 'cpu'
                ? await client.executeCpu(
                    workload.inputs[i],
                    {
                      outputMode: 'summary',
                    },
                    control,
                  )
                : await client.executeMemory(
                    workload.inputs[i],
                    {
                      outputMode: 'summary',
                    },
                    control,
                  );
            if (!current()) return;
            if (response.status === 'completed') {
              row.status = 'completed';
              // Store only authoritative aggregate metrics, never traces.
              if ('aggregates' in response.result)
                row.cpu = response.result.aggregates;
              else row.memory = response.result.metrics;
            } else {
              row.status = 'failed';
              row.error =
                response.status === 'malformed'
                  ? response.error.message
                  : response.error.type === 'invalidInput'
                    ? `Invalid input: ${response.error.errors.map((error) => `${error.field}: ${error.code}`).join('; ')}`
                    : response.error.type === 'executionLimitExceeded'
                      ? 'Execution limit exceeded (processing work or retained output). Reduce the workload or adjust policy settings.'
                      : response.error.type;
            }
          } catch (error) {
            if (!current()) return;
            row.status = 'failed';
            row.error = `Worker failure: ${error instanceof Error ? error.message : String(error)}`;
            for (const remaining of comparison.rows.slice(i + 1))
              remaining.status = 'not run';
            break;
          }
          publish();
          // Give controls a task boundary between jobs as well as between chunks.
          await new Promise<void>((resolve) => setTimeout(resolve, 0));
        }
        if (current()) {
          comparison.status = comparison.rows.every(
            (row) => row.status === 'completed',
          )
            ? 'success'
            : 'partial failure';
          publish();
        }
      } finally {
        // A cancelling comparison owns the slot until disposal is acknowledged.
        // An obsolete completion must not release a newer comparison’s slot.
        if (activeId === id && !cancellation) {
          activeId = undefined;
          stopActive = undefined;
          set({ busy: false });
        }
      }
    },
  }));
}

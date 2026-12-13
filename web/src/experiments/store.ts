import { createStore } from 'zustand/vanilla';
import { initialDraft as cpuDraft, parseDraft as parseCpu } from '../cpu/draft';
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
  policy: PolicyName;
  label: string;
  status: 'queued' | 'running' | 'completed' | 'failed' | 'not run';
  error?: string;
  cpu?: AggregateMetrics;
  memory?: MemoryMetrics;
};
export type Snapshot =
  | { module: 'cpu'; inputs: CpuWorkload[] }
  | { module: 'memory'; inputs: MemoryWorkload[] };
export type Comparison = {
  id: string;
  revision: number;
  snapshot: Snapshot;
  rows: Row[];
  status: 'running' | 'success' | 'partial failure';
};
type Configuration<D> = {
  draft: D;
  selected: PolicyName[];
  revision: number;
  comparison?: Comparison;
  error?: string;
};
type State = {
  module: Module;
  cpu: Configuration<CpuDraft>;
  memory: Configuration<MemoryDraft>;
  busy: boolean;
  switchModule: (module: Module) => void;
  editCpu: (draft: CpuDraft) => void;
  editMemory: (draft: MemoryDraft) => void;
  select: (module: Module, selected: PolicyName[]) => void;
  run: (
    client: Pick<ValidationWorkerClient, 'executeCpu' | 'executeMemory'>,
  ) => Promise<void>;
  abandon: () => void;
};

// Inputs contain only plain arrays, objects, strings and numbers. Freeze the
// materialized snapshot recursively so no algorithm can alter a later job's input.
function freeze<T>(value: T): T {
  if (value && typeof value === 'object') {
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  }
  return value;
}
function snapshot(state: State): Snapshot | string {
  const config = state[state.module];
  if (config.selected.length < 2) return 'Select at least two algorithms.';
  if (state.module === 'cpu') {
    const draft = state.cpu.draft;
    const shared = parseCpu({ ...draft, policy: 'fcfs' });
    if (!shared.input) return Object.values(shared.errors).join(' ');
    const inputs: CpuWorkload[] = [];
    for (const { value } of cpuPolicies) {
      if (!config.selected.includes(value)) continue;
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
    return freeze({ module: 'cpu', inputs });
  }
  const shared = parseMemory(state.memory.draft);
  if (!shared.input) return Object.values(shared.errors).join(' ');
  return freeze({
    module: 'memory',
    inputs: memoryPolicies
      .filter(({ value }) => config.selected.includes(value))
      .map(({ value }) => ({ ...shared.input, algorithm: { type: value } })),
  });
}

export function createExperimentStore() {
  let generation = 0;
  let activeId: string | undefined;
  return createStore<State>((set, get) => ({
    module: 'cpu',
    cpu: { draft: cpuDraft(), selected: ['fcfs', 'sjf'], revision: 0 },
    memory: { draft: memoryDraft(), selected: ['fifo', 'lru'], revision: 0 },
    busy: false,
    switchModule(module) {
      const current = get();
      if (current.module === module) return;
      generation++;
      const previous = current[current.module];
      set({
        module,
        [current.module]: {
          ...previous,
          comparison:
            previous.comparison?.status === 'running'
              ? undefined
              : previous.comparison,
        },
      });
    },
    editCpu(draft) {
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
    abandon() {
      generation++;
      activeId = undefined;
      const state = get();
      set({
        busy: false,
        [state.module]: {
          ...state[state.module],
          comparison:
            state[state.module].comparison?.status === 'running'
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
        status: 'running',
        rows: workload.inputs.map((input) => ({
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
        get()[module].comparison?.id === id;
      const publish = () =>
        set({
          [module]: {
            ...get()[module],
            comparison: { ...comparison, rows: [...comparison.rows] },
          },
        });
      try {
        for (let i = 0; i < workload.inputs.length; i++) {
          if (!current()) return;
          const row = comparison.rows[i];
          row.status = 'running';
          publish();
          try {
            const response =
              workload.module === 'cpu'
                ? await client.executeCpu(workload.inputs[i], {
                    outputMode: 'summary',
                  })
                : await client.executeMemory(workload.inputs[i], {
                    outputMode: 'summary',
                  });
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
        // An obsolete job still occupies the worker until its response arrives.
        // Do not describe invalidation as cancelling that computation.
        if (activeId === id) {
          activeId = undefined;
          set({ busy: false });
        }
      }
    },
  }));
}

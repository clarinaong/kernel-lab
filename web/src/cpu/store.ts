import { createStore } from 'zustand/vanilla';
import type {
  CpuExecutionResult,
  CpuRunResult,
  CpuWorkload,
  SchedulingExecutionError,
} from '../types/generated/inputs';
import { initialDraft, parseDraft, validationFields } from './draft';
import type { CpuDraft, FieldErrors } from './draft';

export type CompletedRun = {
  configuration: CpuWorkload;
  result: CpuExecutionResult;
};
type CpuState = {
  draft: CpuDraft;
  revision: number;
  status: 'idle' | 'running';
  completed?: CompletedRun;
  fields: FieldErrors;
  error?: { kind: 'input' | 'engine' | 'worker'; message: string };
  edit: (update: (draft: CpuDraft) => CpuDraft) => void;
  run: (
    execute: (input: CpuWorkload) => Promise<CpuRunResult>,
  ) => Promise<void>;
  abandon: () => void;
};

function engineMessage(error: SchedulingExecutionError): string {
  switch (error.type) {
    case 'invalidInput':
      return 'Check the marked fields and run again.';
    case 'executionLimitExceeded':
      return 'The simulation exceeded its execution budget. Reduce the workload or use larger quantums and run again.';
    case 'timestampOverflow':
    case 'contextSwitchOverflow':
      return 'The simulation exceeds the supported timestamp range. Reduce durations or overhead and run again.';
    case 'unsupportedAlgorithm':
    case 'unsupportedPriorityBoost':
    case 'unsupportedContextSwitchOverhead':
      return 'This configuration is not supported by the engine. Change the settings and run again.';
    default:
      return 'The engine could not complete this simulation. Change the configuration and run again.';
  }
}

// One store per mounted screen. The request token also protects against cleanup
// and Strict Mode effect replay; revision checks protect edits during execution.
export function createCpuStore() {
  let request = 0;
  return createStore<CpuState>()((set, get) => ({
    draft: initialDraft(),
    revision: 0,
    status: 'idle',
    fields: {},
    edit: (update) =>
      set((state) => ({
        draft: update(state.draft),
        revision: state.revision + 1,
        completed: undefined,
        fields: {},
        error: undefined,
      })),
    abandon: () => {
      request++;
      set({ status: 'idle' });
    },
    run: async (execute) => {
      if (get().status === 'running') return;
      const { draft, revision } = get();
      const parsed = parseDraft(draft);
      if (parsed.errors) {
        set({
          fields: parsed.errors,
          error: {
            kind: 'input',
            message: 'Check the marked fields and run again.',
          },
          completed: undefined,
        });
        return;
      }
      const token = ++request;
      const configuration = parsed.input;
      set({
        status: 'running',
        fields: {},
        error: undefined,
        completed: undefined,
      });
      try {
        const outcome = await execute(configuration);
        if (token !== request) return;
        if (get().revision !== revision) {
          set({ status: 'idle' });
          return;
        }
        if (outcome.status === 'completed') {
          set({
            status: 'idle',
            completed: { configuration, result: outcome.result },
          });
        } else if (outcome.status === 'failed') {
          set({
            status: 'idle',
            fields:
              outcome.error.type === 'invalidInput'
                ? validationFields(outcome.error.errors)
                : {},
            error: { kind: 'engine', message: engineMessage(outcome.error) },
          });
        } else {
          set({
            status: 'idle',
            error: {
              kind: 'engine',
              message:
                'The engine could not read this configuration. Check the inputs and run again.',
            },
          });
        }
      } catch {
        if (token !== request) return;
        if (get().revision !== revision) {
          set({ status: 'idle' });
          return;
        }
        set({
          status: 'idle',
          error: {
            kind: 'worker',
            message: 'The simulation worker failed. Run again to retry.',
          },
        });
      }
    },
  }));
}

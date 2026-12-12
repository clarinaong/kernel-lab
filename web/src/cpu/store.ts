import { createStore } from 'zustand/vanilla';
import { eventLabel, inspectionAvailability } from './inspection-state';
import { formatMetric } from '../components/metric-format';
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
  // Boundary zero is before event zero; boundary n is after events[n - 1].
  boundary: number;
  announcement: string;
  selectBoundary: (boundary: number) => void;
  step: (direction: -1 | 1) => void;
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
    boundary: 0,
    announcement: '',
    selectBoundary: (boundary) => {
      const { completed } = get();
      if (
        inspectionAvailability(completed) !== 'ready' ||
        !Number.isInteger(boundary)
      )
        return;
      const count = completed?.result.trace?.events.length ?? 0;
      if (boundary < 0 || boundary > count) return;
      set({ boundary, announcement: '' });
    },
    step: (direction) => {
      const { completed, boundary } = get();
      if (inspectionAvailability(completed) !== 'ready') return;
      const events = completed?.result.trace?.events ?? [];
      const next = boundary + direction;
      if (next < 0 || next > events.length || events.length === 0) return;
      const event = events[next - 1];
      set({
        boundary: next,
        announcement: event
          ? `Event ${next} of ${events.length} · ${formatMetric(event.time, { format: 'count' })} simulated ticks · ${eventLabel(event)}`
          : 'Initial state',
      });
    },
    edit: (update) =>
      set((state) => ({
        draft: update(state.draft),
        revision: state.revision + 1,
        completed: undefined,
        boundary: 0,
        announcement: '',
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
          boundary: 0,
          announcement: '',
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
        boundary: 0,
        announcement: '',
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
            boundary: 0,
            announcement: '',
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

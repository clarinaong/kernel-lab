import { createStore } from 'zustand/vanilla';
import type {
  MemoryExecutionResult,
  MemoryRunResult,
  MemoryWorkload,
} from '../types/generated/inputs';
import { initialDraft, parseDraft, validationFields } from './draft';
import type { FieldErrors, MemoryDraft } from './draft';

export type CompletedMemoryRun = {
  configuration: MemoryWorkload;
  result: MemoryExecutionResult;
};
type MemoryState = {
  draft: MemoryDraft;
  revision: number;
  status: 'idle' | 'running';
  completed?: CompletedMemoryRun;
  selectedReference: number | null;
  selectReference: (index: number | null) => void;
  fields: FieldErrors;
  error?: { kind: 'input' | 'engine' | 'worker'; message: string };
  edit: (update: (draft: MemoryDraft) => MemoryDraft) => void;
  run: (
    execute: (input: MemoryWorkload) => Promise<MemoryRunResult>,
  ) => Promise<void>;
  abandon: () => void;
};
// Feature-local ownership and request/revision guards mirror CPU execution,
// without importing CPU navigation or playback state.
export function createMemoryStore() {
  let request = 0;
  return createStore<MemoryState>()((set, get) => ({
    draft: initialDraft(),
    revision: 0,
    status: 'idle',
    fields: {},
    selectedReference: null,
    selectReference: (index) => {
      const events = get().completed?.result.events;
      if (
        !events ||
        (index !== null &&
          (!Number.isInteger(index) || index < 0 || index >= events.length))
      )
        return;
      set({ selectedReference: index });
    },
    edit: (update) =>
      set((state) => ({
        draft: update(state.draft),
        revision: state.revision + 1,
        completed: undefined,
        selectedReference: null,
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
          selectedReference: null,
        });
        return;
      }
      const token = ++request;
      const configuration = parsed.input;
      set({
        status: 'running',
        completed: undefined,
        selectedReference: null,
        fields: {},
        error: undefined,
      });
      try {
        const outcome = await execute(configuration);
        if (token !== request) return;
        if (get().revision !== revision) {
          set({ status: 'idle' });
          return;
        }
        if (outcome.status === 'completed')
          set({
            status: 'idle',
            completed: { configuration, result: outcome.result },
            selectedReference: null,
          });
        else if (outcome.status === 'malformed')
          set({
            status: 'idle',
            error: {
              kind: 'engine',
              message:
                'The engine could not read this configuration. Check the inputs and run again.',
            },
          });
        else {
          const invalid = outcome.error.type === 'invalidInput';
          set({
            status: 'idle',
            fields:
              outcome.error.type === 'invalidInput'
                ? validationFields(outcome.error.errors)
                : {},
            error: {
              kind: 'engine',
              message: invalid
                ? 'Check the marked fields and run again.'
                : outcome.error.type === 'executionLimitExceeded'
                  ? 'The simulation exceeded its execution budget. Use fewer references and run again.'
                  : 'The engine could not complete this simulation. Change the configuration and run again.',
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

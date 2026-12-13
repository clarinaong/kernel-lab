import { createPlaybackTimer } from '../playback/timer';
import type { PlaybackSpeed } from '../playback/speed';
import { hasReferenceTrace } from './inspection-state';
import { createStore } from 'zustand/vanilla';
import type {
  MemoryExecutionResult,
  MemoryRunResult,
  MemoryWorkload,
} from '../types/generated/inputs';
import { initialDraft, parseDraft, validationFields } from './draft';
import type { FieldErrors, MemoryDraft } from './draft';
import { memoryExampleDraft, type MemoryExampleId } from './examples';

export type CompletedMemoryRun = {
  configuration: MemoryWorkload;
  result: MemoryExecutionResult;
};
type MemoryState = {
  draft: MemoryDraft;
  loadedExampleId?: MemoryExampleId;
  exampleModified: boolean;
  loadExample: (id: MemoryExampleId) => void;
  revision: number;
  status: 'idle' | 'running';
  completed?: CompletedMemoryRun;
  playing: boolean;
  speed: PlaybackSpeed;
  announcement: string;
  play: () => void;
  pause: () => void;
  reset: () => void;
  step: (direction: -1 | 1, source?: 'playback') => void;
  setSpeed: (speed: PlaybackSpeed) => void;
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
// One reference cursor drives navigation and all recorded-state projections.
export function createMemoryStore() {
  let request = 0;
  const { stop, schedule } = createPlaybackTimer(
    () => store.getState(),
    () => store.getState().step(1, 'playback'),
  );
  const position = (index: number | null) =>
    index === null
      ? 'Initial state'
      : `Reference ${index} of ${getCount() - 1}`;
  const getCount = () => store.getState().completed?.result.events?.length ?? 0;
  const store = createStore<MemoryState>()((set, get) => ({
    draft: initialDraft(),
    exampleModified: false,
    loadExample: (id) => {
      request++;
      stop();
      set((state) => ({
        draft: memoryExampleDraft(id),
        loadedExampleId: id,
        exampleModified: false,
        revision: state.revision + 1,
        status: 'idle',
        completed: undefined,
        playing: false,
        selectedReference: null,
        announcement: '',
        fields: {},
        error: undefined,
      }));
    },
    revision: 0,
    status: 'idle',
    fields: {},
    playing: false,
    announcement: '',
    selectedReference: null,
    speed: 1,
    setSpeed: (speed) => {
      if (get().speed === speed) return;
      set({ speed });
      if (get().playing) schedule();
    },
    play: () => {
      if (
        get().playing ||
        !hasReferenceTrace(get().completed) ||
        (get().selectedReference ?? -1) + 1 >= getCount()
      )
        return;
      set({ playing: true, announcement: 'Playback started' });
      schedule();
    },
    pause: () => {
      stop();
      if (get().playing)
        set({ playing: false, announcement: 'Playback paused' });
    },
    reset: () => {
      stop();
      set({
        playing: false,
        selectedReference: null,
        announcement: 'Playback reset. Initial state',
      });
    },
    step: (direction, source) => {
      const manual = source !== 'playback';
      const wasPlaying = get().playing;
      if (manual) stop();
      const next = (get().selectedReference ?? -1) + direction;
      if (
        !hasReferenceTrace(get().completed) ||
        !getCount() ||
        next < -1 ||
        next >= getCount()
      ) {
        get().pause();
        return;
      }
      const finished = next === getCount() - 1;
      if (finished) stop();
      const selectedReference = next === -1 ? null : next;
      set({
        selectedReference,
        playing: !manual && !finished,
        announcement: manual
          ? `${wasPlaying ? 'Playback paused. ' : ''}${position(selectedReference)}`
          : finished
            ? 'Playback completed'
            : get().announcement,
      });
    },
    selectReference: (index) => {
      if (
        !hasReferenceTrace(get().completed) ||
        (index !== null &&
          (!Number.isInteger(index) || index < 0 || index >= getCount()))
      )
        return;
      stop();
      set({
        selectedReference: index,
        playing: false,
        announcement: `${get().playing ? 'Playback paused. ' : ''}${position(index)}`,
      });
    },
    edit: (update) => {
      stop();
      set((state) => ({
        draft: update(state.draft),
        exampleModified: state.loadedExampleId !== undefined,
        revision: state.revision + 1,
        completed: undefined,
        playing: false,
        announcement: '',
        selectedReference: null,
        fields: {},
        error: undefined,
      }));
    },
    abandon: () => {
      request++;
      stop();
      set({ status: 'idle', playing: false });
    },
    run: async (execute) => {
      if (get().status === 'running') return;
      stop();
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
          playing: false,
          announcement: '',
          selectedReference: null,
        });
        return;
      }
      const token = ++request;
      const configuration = parsed.input;
      set({
        status: 'running',
        completed: undefined,
        playing: false,
        announcement: '',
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
            playing: false,
            announcement: '',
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
  return store;
}

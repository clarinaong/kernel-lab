import { createStore } from 'zustand/vanilla';
import { cpuPlaybackIntervals, type PlaybackSpeed } from '../playback/speed';
import { createPlaybackTimer } from '../playback/timer';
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
import { cpuExampleDraft, type CpuExampleId } from './examples';

export type CompletedRun = {
  configuration: CpuWorkload;
  result: CpuExecutionResult;
};
type CpuState = {
  draft: CpuDraft;
  loadedExampleId?: CpuExampleId;
  exampleModified: boolean;
  loadExample: (id: CpuExampleId) => void;
  revision: number;
  status: 'idle' | 'running';
  completed?: CompletedRun;
  // Boundary zero is before event zero; boundary n is after events[n - 1].
  boundary: number;
  playbackTime: number;
  announcement: string;
  playing: boolean;
  speed: PlaybackSpeed;
  setSpeed: (speed: PlaybackSpeed) => void;
  play: () => void;
  pause: () => void;
  reset: () => void;
  selectBoundary: (boundary: number) => void;
  step: (direction: -1 | 1, source?: 'playback') => void;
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
  const { stop: stopTimer, schedule: schedulePlayback } = createPlaybackTimer(
    () => store.getState(),
    () =>
      advanceTo(
        Math.min(
          store.getState().playbackTime + 1,
          store.getState().completed?.result.finalTime ?? 0,
        ),
      ),
    cpuPlaybackIntervals,
  );
  function advanceTo(time: number) {
    const { completed, boundary } = store.getState();
    if (!completed?.result.trace) return;
    const events = completed.result.trace.events;
    let next = boundary;
    // Consume only recorded events; the presentation clock never schedules work.
    while (next < events.length && events[next].time <= time) next++;
    const finished = time >= completed.result.finalTime;
    if (finished) stopTimer();
    store.setState({
      playbackTime: time,
      boundary: next,
      playing: !finished,
      ...(finished ? { announcement: 'Playback completed' } : {}),
    });
  }
  const store = createStore<CpuState>()((set, get) => ({
    draft: initialDraft(),
    exampleModified: false,
    loadExample: (id) => {
      request++;
      stopTimer();
      set((state) => ({
        draft: cpuExampleDraft(id),
        loadedExampleId: id,
        exampleModified: false,
        revision: state.revision + 1,
        status: 'idle',
        completed: undefined,
        playing: false,
        boundary: 0,
        playbackTime: 0,
        announcement: '',
        fields: {},
        error: undefined,
      }));
    },
    revision: 0,
    status: 'idle',
    fields: {},
    boundary: 0,
    playbackTime: 0,
    announcement: '',
    playing: false,
    speed: 1,
    setSpeed: (speed) => {
      if (speed === get().speed) return;
      set({ speed });
      if (get().playing) schedulePlayback();
    },
    play: () => {
      const { completed, boundary, playing, playbackTime } = get();
      if (playing || inspectionAvailability(completed) !== 'ready') return;
      const count = completed?.result.trace?.events.length ?? 0;
      if (boundary >= count) return;
      set({ playing: true, announcement: 'Playback started' });
      advanceTo(playbackTime);
      if (get().playing) schedulePlayback();
    },
    pause: () => {
      stopTimer();
      if (get().playing)
        set({ playing: false, announcement: 'Playback paused' });
    },
    reset: () => {
      stopTimer();
      if (inspectionAvailability(get().completed) !== 'ready') return;
      set({
        playing: false,
        boundary: 0,
        playbackTime: 0,
        announcement: 'Playback reset. Initial state',
      });
    },
    selectBoundary: (boundary) => {
      const { completed } = get();
      if (
        inspectionAvailability(completed) !== 'ready' ||
        !Number.isInteger(boundary)
      )
        return;
      const count = completed?.result.trace?.events.length ?? 0;
      if (boundary < 0 || boundary > count) return;
      stopTimer();
      set({
        boundary,
        playbackTime:
          boundary === 0
            ? 0
            : completed!.result.trace!.events[boundary - 1].time,
        playing: false,
        announcement: get().playing ? 'Playback paused' : '',
      });
    },
    step: (direction, source) => {
      const manual = source !== 'playback';
      const wasPlaying = get().playing;
      if (manual) stopTimer();
      const { completed, boundary } = get();
      if (inspectionAvailability(completed) !== 'ready') {
        get().pause();
        return;
      }
      const events = completed?.result.trace?.events ?? [];
      const next = boundary + direction;
      if (next < 0 || next > events.length || events.length === 0) {
        get().pause();
        return;
      }
      const finished = next === events.length;
      if (finished) stopTimer();
      const event = events[next - 1];
      set({
        boundary: next,
        playbackTime: event?.time ?? 0,
        playing: !manual && !finished,
        announcement: !manual
          ? finished
            ? 'Playback completed'
            : get().announcement
          : `${wasPlaying ? 'Playback paused. ' : ''}${
              event
                ? `Event ${next} of ${events.length} · ${formatMetric(event.time, { format: 'count' })} simulated ticks · ${eventLabel(event)}`
                : 'Initial state'
            }`,
      });
    },
    edit: (update) => {
      stopTimer();
      set((state) => ({
        draft: update(state.draft),
        exampleModified: state.loadedExampleId !== undefined,
        revision: state.revision + 1,
        completed: undefined,
        playing: false,
        boundary: 0,
        playbackTime: 0,
        announcement: '',
        fields: {},
        error: undefined,
      }));
    },
    abandon: () => {
      request++;
      stopTimer();
      set({ status: 'idle', playing: false });
    },
    run: async (execute) => {
      if (get().status === 'running') return;
      stopTimer();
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
          boundary: 0,
          playbackTime: 0,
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
        playing: false,
        boundary: 0,
        playbackTime: 0,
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
            playbackTime: 0,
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
  return store;
}

import { Button, Select } from '../components/controls';
import { inspectionAvailability } from './inspection-state';
import type { CompletedRun } from './store';
import { playbackSpeeds, type PlaybackSpeed } from '../playback/speed';

export function CpuEventControls({
  run,
  boundary,
  step,
  playing,
  speed,
  setSpeed,
  play,
  pause,
  reset,
  announcement,
}: {
  run?: CompletedRun;
  boundary: number;
  step: (direction: -1 | 1) => void;
  playing: boolean;
  speed: PlaybackSpeed;
  setSpeed: (speed: PlaybackSpeed) => void;
  play: () => void;
  pause: () => void;
  reset: () => void;
  announcement: string;
}) {
  const available = inspectionAvailability(run) === 'ready';
  const count = available ? (run?.result.trace?.events.length ?? 0) : 0;
  return (
    <section aria-label="CPU event navigation" className="space-y-3">
      <p className="font-semibold">
        {boundary === 0 ? 'Initial state' : `Event ${boundary} of ${count}`}
      </p>
      <div className="flex flex-wrap gap-3">
        <Button
          disabled={!count || (!playing && boundary === count)}
          onClick={playing ? pause : play}
        >
          {playing ? 'Pause' : 'Play'}
        </Button>
        <Button appearance="secondary" disabled={!count} onClick={reset}>
          Reset
        </Button>
        <Button
          appearance="secondary"
          disabled={!count || boundary === 0}
          onClick={() => step(-1)}
        >
          Previous event
        </Button>
        <Button
          appearance="secondary"
          disabled={!count || boundary === count}
          onClick={() => step(1)}
        >
          Next event
        </Button>
      </div>
      <div className="max-w-xs">
        <Select
          label="Playback speed"
          value={speed}
          helpText="Changes event playback speed, not simulated CPU time."
          onChange={(event) => {
            const selected = playbackSpeeds.find(
              (speed) => String(speed) === event.target.value,
            );
            if (selected !== undefined) setSpeed(selected);
          }}
        >
          {playbackSpeeds.map((speed) => (
            <option key={speed} value={speed}>
              {speed}× speed
            </option>
          ))}
        </Select>
      </div>
      {!available ? (
        <p className="text-label text-secondary">
          Run a simulation with a complete, displayable trace to step through
          events.
        </p>
      ) : count === 0 ? (
        <p className="text-label text-secondary">
          This trace contains no events.
        </p>
      ) : null}
      <p
        role="status"
        aria-label="Event navigation announcement"
        aria-live="polite"
        aria-atomic="true"
        className="sr-only"
      >
        {announcement}
      </p>
    </section>
  );
}

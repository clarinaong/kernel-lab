import { Icon } from '../components/icon';
import { Button, Select } from '../components/controls';
import { hasReferenceTrace } from './inspection-state';
import type { CompletedMemoryRun } from './store';
import { playbackSpeeds, type PlaybackSpeed } from '../playback/speed';

export function MemoryPlaybackControls({
  completed: run,
  selectedReference,
  step,
  playing,
  speed,
  setSpeed,
  play,
  pause,
  reset,
  announcement,
  runForm,
  runBusy = false,
}: {
  completed?: CompletedMemoryRun;
  selectedReference: number | null;
  step: (direction: -1 | 1) => void;
  playing: boolean;
  speed: PlaybackSpeed;
  setSpeed: (speed: PlaybackSpeed) => void;
  play: () => void;
  pause: () => void;
  reset: () => void;
  announcement: string;
  runForm?: string;
  runBusy?: boolean;
}) {
  const available = hasReferenceTrace(run);
  const boundary = (selectedReference ?? -1) + 1;
  const count = available ? (run?.result.events?.length ?? 0) : 0;
  return (
    <section
      aria-label="Reference navigation"
      className="playback-controls space-y-3"
    >
      <p className="playback-position font-semibold">
        {boundary === 0
          ? 'Initial state'
          : `Reference ${selectedReference} of ${count - 1}`}
      </p>
      <div className="playback-actions flex flex-wrap gap-3">
        {runForm && (
          <Button
            appearance={available ? 'secondary' : 'primary'}
            type="submit"
            form={runForm}
            disabled={runBusy}
          >
            <Icon name="play" size={14} />
            Run simulation
          </Button>
        )}
        <Button
          appearance="secondary"
          disabled={!count || (!playing && boundary === count)}
          onClick={playing ? pause : play}
        >
          <Icon name={playing ? 'pause' : 'play'} size={14} />
          {playing ? 'Pause' : 'Play'}
        </Button>
        <Button appearance="secondary" disabled={!count} onClick={reset}>
          <Icon name="reset" size={14} />
          Reset
        </Button>
        <Button
          appearance="secondary"
          disabled={!count || boundary === 0}
          onClick={() => step(-1)}
        >
          Previous reference
        </Button>
        <Button
          appearance={available ? 'primary' : 'secondary'}
          disabled={!count || boundary === count}
          onClick={() => step(1)}
        >
          Next reference
        </Button>
      </div>
      <div className="playback-speed max-w-xs">
        <Select
          label="Playback speed"
          value={speed}
          helpText="1× plays one reference every 1.5 seconds."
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
          references.
        </p>
      ) : count === 0 ? (
        <p className="text-label text-secondary">
          This trace contains no references.
        </p>
      ) : null}
      <p
        role="status"
        aria-label="Reference navigation announcement"
        aria-live="polite"
        aria-atomic="true"
        className="sr-only"
      >
        {announcement}
      </p>
    </section>
  );
}

import { playbackIntervals, type PlaybackSpeed } from './speed';

// One presentation step per callback, with no elapsed-time catch-up. Restarting
// invalidates callbacks already queued and waits a full interval at the new speed.
export function createPlaybackTimer(
  get: () => { completed?: unknown; playing: boolean; speed: PlaybackSpeed },
  advance: () => void,
  intervals = playbackIntervals,
) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let version = 0;
  function stop() {
    version++;
    clearTimeout(timer);
    timer = undefined;
  }
  function schedule() {
    stop();
    const { completed, speed } = get();
    const interval = intervals[speed];
    const scheduledVersion = version;
    function tick() {
      if (
        scheduledVersion !== version ||
        get().completed !== completed ||
        !get().playing
      )
        return;
      timer = undefined;
      advance();
      if (scheduledVersion === version && get().playing)
        timer = setTimeout(tick, interval);
    }
    timer = setTimeout(tick, interval);
  }
  return { stop, schedule };
}

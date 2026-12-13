import type { CompletedMemoryRun } from './store';
import type { MemoryEvent } from '../types/generated/inputs';

export const REFERENCE_PAGE_SIZE = 12;
export const FRAME_PAGE_SIZE = 12;

// Apply only explicit Rust deltas. Hits leave frames unchanged; faults replace
// the recorded slot. Keep one sparse projection, never a snapshot per reference.
export function projectMemory(
  events: readonly MemoryEvent[],
  selected: number | null,
  includeClock = false,
) {
  const frames = new Map<number, number>();
  const clock = includeClock
    ? { hand: 0, referenceBits: new Map<number, boolean>() }
    : undefined;
  let hits = 0;
  let faults = 0;
  let evictions = 0;
  for (let index = 0; selected !== null && index <= selected; index++) {
    const event = events[index];
    if (event.outcome === 'hit') hits++;
    else {
      faults++;
      frames.set(event.frameIndex, event.page);
    }
    if (event.evictedPage !== null) evictions++;
    if (clock && event.clock) {
      // Replay the recorded clears before the accessed slot's final bit. A
      // replacement can clear and then set the same slot during one reference.
      for (const frame of event.clock.clearedFrames)
        clock.referenceBits.set(frame, false);
      clock.referenceBits.set(event.frameIndex, event.clock.referenceBit);
      clock.hand = event.clock.handAfter;
    }
  }
  return { frames, hits, faults, evictions, ...(clock ? { clock } : {}) };
}

// Arithmetic ranges stay sparse even for a JavaScript-safe maximum frame count.
export function visibleRange(total: number, page: number, size: number) {
  const start = page * size;
  const end = Math.min(total, start + size);
  return { start, end, pages: Math.ceil(total / size) };
}

export function hasReferenceTrace(run?: CompletedMemoryRun) {
  const events = run?.result.events;
  return (
    !!run &&
    !!events &&
    events.length === run.configuration.references.length &&
    (run.configuration.algorithm.type !== 'clock' ||
      events.every((event) => !!event.clock))
  );
}

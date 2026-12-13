import type { MemoryEvent } from '../types/generated/inputs';

export const REFERENCE_PAGE_SIZE = 12;
export const FRAME_PAGE_SIZE = 12;

// Apply only explicit Rust deltas. Hits leave frames unchanged; faults replace
// the recorded slot. Keep one sparse projection, never a snapshot per reference.
export function projectMemory(
  events: readonly MemoryEvent[],
  selected: number | null,
) {
  const frames = new Map<number, number>();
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
  }
  return { frames, hits, faults, evictions };
}

// Arithmetic ranges stay sparse even for a JavaScript-safe maximum frame count.
export function visibleRange(total: number, page: number, size: number) {
  const start = page * size;
  const end = Math.min(total, start + size);
  return { start, end, pages: Math.ceil(total / size) };
}

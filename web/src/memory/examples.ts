import type { MemoryWorkload } from '../types/generated/inputs';
import type { MemoryDraft } from './draft';

export type MemoryExampleId =
  | 'repeated-working-set'
  | 'fifo-versus-recency'
  | 'optimal-future-knowledge'
  | 'clock-second-chances'
  | 'belady-three-frames'
  | 'belady-four-frames';

export const memoryExamples: {
  id: MemoryExampleId;
  label: string;
  description: string;
  observation: string;
}[] = [
  {
    id: 'repeated-working-set',
    label: 'Repeated working set',
    description:
      'A small working set repeats under LRU and fits in the available frames.',
    observation:
      'Step through the initial faults, then watch for hits when the same pages return.',
  },
  {
    id: 'fifo-versus-recency',
    label: 'FIFO versus recency',
    description:
      'A hit on page 1 updates its LRU recency without changing its frame.',
    observation:
      'Inspect the eviction when page 4 arrives. Then change the algorithm to FIFO and press Run with the same references to compare insertion order with recent use.',
  },
  {
    id: 'optimal-future-knowledge',
    label: 'Optimal future knowledge',
    description:
      'Optimal uses future references to choose a victim. This future knowledge makes it an offline theoretical baseline.',
    observation:
      'When page 4 arrives, inspect which resident page is never referenced again and which page is evicted.',
  },
  {
    id: 'clock-second-chances',
    label: 'Clock second chances',
    description:
      'Clock uses reference bits and a rotating hand to give recently accessed pages a second chance.',
    observation:
      'Inspect the ordered bit clears, hand movement, and replacement when page 4 arrives, then follow the remaining references.',
  },
  {
    id: 'belady-three-frames',
    label: 'Belady’s anomaly — 3 frames',
    description:
      'FIFO can incur more faults with more frames. This can happen for particular workloads; it does not happen for every workload or every policy.',
    observation:
      'Run this variant and note its fault count, then load and run the 4-frame variant with the same references to compare the completed counts.',
  },
  {
    id: 'belady-four-frames',
    label: 'Belady’s anomaly — 4 frames',
    description:
      'FIFO can incur more faults with more frames. This can happen for particular workloads; it does not happen for every workload or every policy.',
    observation:
      'Run this variant and compare its fault count with the separately loaded 3-frame variant. Each variant needs its own Run.',
  },
];

// Engine inputs are separate from descriptions and contain no expected output.
export const memoryExampleConfigurations: Record<
  MemoryExampleId,
  MemoryWorkload
> = {
  'repeated-working-set': {
    algorithm: { type: 'lru' },
    frameCount: 3,
    references: [1, 2, 3, 1, 2, 3, 1, 2, 3],
  },
  'fifo-versus-recency': {
    algorithm: { type: 'lru' },
    frameCount: 3,
    references: [1, 2, 3, 1, 4],
  },
  'optimal-future-knowledge': {
    algorithm: { type: 'optimal' },
    frameCount: 3,
    references: [1, 2, 3, 4, 1, 2],
  },
  'clock-second-chances': {
    algorithm: { type: 'clock' },
    frameCount: 3,
    references: [1, 2, 3, 1, 4, 2, 5],
  },
  'belady-three-frames': {
    algorithm: { type: 'fifo' },
    frameCount: 3,
    references: [1, 2, 3, 4, 1, 2, 5, 1, 2, 3, 4, 5],
  },
  'belady-four-frames': {
    algorithm: { type: 'fifo' },
    frameCount: 4,
    references: [1, 2, 3, 4, 1, 2, 5, 1, 2, 3, 4, 5],
  },
};

export function memoryExampleDraft(id: MemoryExampleId): MemoryDraft {
  const { algorithm, frameCount, references } = memoryExampleConfigurations[id];
  return {
    policy: algorithm.type,
    frames: String(frameCount),
    references: references.join(', '),
  };
}

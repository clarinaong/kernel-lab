export const playbackSpeeds = [0.5, 1, 2, 4] as const;
export type PlaybackSpeed = (typeof playbackSpeeds)[number];

// Presentation delays per recorded event; these never change simulated time.
export const playbackIntervals: Record<PlaybackSpeed, number> = {
  0.5: 1_000,
  1: 500,
  2: 250,
  4: 125,
};

export const playbackSpeeds = [0.5, 1, 2, 4] as const;
export type PlaybackSpeed = (typeof playbackSpeeds)[number];

// Presentation delays per recorded event; these never change simulated time.
export const playbackIntervals: Record<PlaybackSpeed, number> = {
  0.5: 3_000,
  1: 1_500,
  2: 750,
  4: 375,
};

// CPU playback follows simulated ticks rather than individual engine events.
export const cpuPlaybackIntervals: Record<PlaybackSpeed, number> = {
  0.5: 2_000,
  1: 1_000,
  2: 500,
  4: 250,
};

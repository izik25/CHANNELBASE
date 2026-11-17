/**
 * Time estimates for the two long waits a creator watches: building a channel and producing a
 * video. The API replaces these defaults with the median of recent real runs once there are
 * enough of them, so the estimate follows the providers' actual speed.
 */

/** The jobs that make one video, in the order the worker chains them. */
export const EPISODE_JOB_CHAIN = [
  "GENERATE_SCRIPT",
  "BREAKDOWN_EPISODE",
  "GENERATE_IMAGE",
  "GENERATE_VOICE",
  "GENERATE_VIDEO",
  "GENERATE_MUSIC",
  "ASSEMBLE_VIDEO",
  "GENERATE_THUMBNAIL",
  "GENERATE_METADATA",
] as const;
export type EpisodeChainJob = (typeof EPISODE_JOB_CHAIN)[number];
export type EtaJob = EpisodeChainJob | "CREATE_CHANNEL";

/** Starting guesses (seconds per job) until there is real history to learn from. */
export const DEFAULT_JOB_SECONDS: Record<EtaJob, number> = {
  CREATE_CHANNEL: 150,
  GENERATE_SCRIPT: 60,
  BREAKDOWN_EPISODE: 60,
  GENERATE_IMAGE: 120,
  GENERATE_VOICE: 60,
  GENERATE_VIDEO: 540,
  GENERATE_MUSIC: 90,
  ASSEMBLE_VIDEO: 90,
  GENERATE_THUMBNAIL: 40,
  GENERATE_METADATA: 60,
};

/** Sent alongside progress events: when this run began and when it should be done. */
export interface ProductionEta {
  startedAt: string;
  estimatedEndAt: string;
}

/**
 * Milliseconds left in the video chain: what's left of the current job (never below zero when it
 * runs long) plus every job after it. `currentIndex` past the end means only wrap-up is left.
 */
export function remainingChainMs(typicalSeconds: Record<EtaJob, number>, currentIndex: number, msInCurrentJob: number): number {
  let remaining = 0;
  for (let i = Math.max(0, currentIndex); i < EPISODE_JOB_CHAIN.length; i++) {
    const jobMs = typicalSeconds[EPISODE_JOB_CHAIN[i]!] * 1000;
    remaining += i === currentIndex ? Math.max(0, jobMs - msInCurrentJob) : jobMs;
  }
  return remaining;
}

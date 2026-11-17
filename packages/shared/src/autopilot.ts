/**
 * Autopilot pacing. A plan's videos are spread evenly over its billing period, so a channel
 * on autopilot publishes steadily all month instead of spending the whole allowance in the
 * first days. Slot i of N opens at periodStart + i·(period / N); slot 0 opens immediately,
 * so the first video starts as soon as the creator has a plan and a connected channel.
 */

/** How often the worker's autopilot scheduler runs. */
export const AUTOPILOT_TICK_MS = 5 * 60 * 1000;

/**
 * Queue job name for an extra autopilot pass right now, sent the moment a channel becomes able to
 * produce (YouTube linked, build finished, plan bought, autopilot switched on) so the first video
 * doesn't wait for the next scheduled tick.
 */
export const AUTOPILOT_KICK_JOB = "AUTOPILOT_KICK";

/** A production failure is retried automatically this many times before it waits for the creator. */
export const AUTOPILOT_MAX_RETRIES = 2;

/** Wait this long after a failure before retrying, so a provider outage has time to clear. */
export const AUTOPILOT_RETRY_DELAY_MS = 15 * 60 * 1000;

/** An episode in production with no job activity for this long is treated as stalled. */
export const AUTOPILOT_STALL_MS = 2 * 60 * 60 * 1000;

/** Below this quality score (0-100), or with any risk flag, a video waits for the creator instead of auto-publishing. */
export const AUTOPILOT_MIN_QUALITY_SCORE = 50;

export interface AutopilotAllowance {
  periodStart: Date;
  periodEnd: Date;
  /** Videos the plan allows in this period. */
  limit: number;
}

/** When slot `index` (0-based) of the period opens. */
export function autopilotSlotTime(allowance: AutopilotAllowance, index: number): Date {
  const span = allowance.periodEnd.getTime() - allowance.periodStart.getTime();
  return new Date(allowance.periodStart.getTime() + Math.floor((span * index) / Math.max(1, allowance.limit)));
}

/** How many videos the pace allows to have been started by `now` (never more than the plan's limit). */
export function autopilotVideosDue(allowance: AutopilotAllowance, now: Date): number {
  if (allowance.limit <= 0 || now < allowance.periodStart) return 0;
  const span = allowance.periodEnd.getTime() - allowance.periodStart.getTime();
  if (span <= 0) return allowance.limit;
  const elapsed = now.getTime() - allowance.periodStart.getTime();
  return Math.min(allowance.limit, Math.floor((elapsed * allowance.limit) / span) + 1);
}

/** When the next video may start given how many were already started, or null once the period's allowance is used. */
export function nextAutopilotSlot(allowance: AutopilotAllowance, used: number): Date | null {
  if (used >= allowance.limit) return null;
  return autopilotSlotTime(allowance, Math.max(0, used));
}

export const AUTOPILOT_STATES = [
  /** The channel is in manual mode. */
  "OFF",
  /** The channel isn't built yet (or is paused/archived). */
  "NOT_READY",
  /** No plan with videos; nothing can be produced. */
  "NEEDS_PLAN",
  /** No YouTube channel connected; nothing is produced until there is somewhere to publish. */
  "NEEDS_YOUTUBE",
  /** A video is being made right now. */
  "PRODUCING",
  /** Waiting for the next slot in the plan's pace. */
  "WAITING",
  /** Every video of this billing period has been made; resumes when the plan renews. */
  "QUOTA_USED",
  /** New productions are paused platform-side for now (the admin's spend cap); resumes by itself. */
  "ON_HOLD",
] as const;
export type AutopilotState = (typeof AUTOPILOT_STATES)[number];

export interface AutopilotEpisodeRef {
  id: string;
  title: string;
}

export interface AutopilotStatus {
  mode: "MANUAL" | "AUTOPILOT";
  state: AutopilotState;
  /** When the next video starts (ISO); in the past means "within a few minutes". */
  nextVideoAt: string | null;
  producing: AutopilotEpisodeRef | null;
  /** READY videos the quality check held back from auto-publishing; they wait for the creator's Publish click. */
  heldForReview: AutopilotEpisodeRef[];
  /** Videos whose automatic upload failed; publishing is never retried automatically, to avoid double uploads. */
  publishFailed: AutopilotEpisodeRef[];
  /** Videos that failed production and used up their automatic retries. */
  productionFailed: AutopilotEpisodeRef[];
  quota: { used: number; limit: number; periodEnd: string } | null;
}

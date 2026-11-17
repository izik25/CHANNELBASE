import { prisma } from "@channelbase/database";
import {
  AUTOPILOT_MAX_RETRIES,
  AUTOPILOT_MIN_QUALITY_SCORE,
  nextAutopilotSlot,
  type AutopilotEpisodeRef,
  type AutopilotStatus,
  type EpisodeStatus,
} from "@channelbase/shared";
import { countVideosSince, getAutopilotAllowance } from "./video-quota.js";
import { checkSpendGuard } from "./spend-guard.js";

/** Statuses an episode passes through between "Start" and READY. */
export const IN_PRODUCTION_STATUSES: EpisodeStatus[] = [
  "PLANNED",
  "SCRIPTING",
  "SCRIPT_REVIEW",
  "SCENE_BREAKDOWN",
  "ASSET_GENERATION",
  "VOICE_GENERATION",
  "VIDEO_GENERATION",
  "ASSEMBLY",
  "QUALITY_REVIEW",
];

/** Idempotency-key prefixes of the jobs autopilot queues, so its own history can be told apart from the creator's clicks. */
export const AUTOPILOT_KEYS = {
  start: (episodeId: string) => `autopilot-start:${episodeId}`,
  retryPrefix: (episodeId: string) => `autopilot-retry:${episodeId}:`,
  publish: (episodeId: string) => `autopilot-publish:${episodeId}`,
  plan: (channelId: string, afterPlanId: string) => `autopilot-plan:${channelId}:${afterPlanId}`,
};

/** The YouTube channel videos are uploaded to; a "pending:" account is still waiting for its channel to be created. */
export function findPublishableYouTubeAccount(channelId: string) {
  return prisma.platformAccount.findFirst({
    where: { channelId, platform: "YOUTUBE", NOT: { externalAccountId: { startsWith: "pending:" } } },
    orderBy: { connectedAt: "desc" },
  });
}

/** Whether a READY episode's latest quality review lets autopilot publish it without the creator. */
export function passesQualityGate(review: { overallScore: number; riskCategories: unknown } | null): boolean {
  if (!review) return false;
  const risks = Array.isArray(review.riskCategories) ? review.riskCategories : [];
  return risks.length === 0 && review.overallScore >= AUTOPILOT_MIN_QUALITY_SCORE;
}

/** How many times autopilot has already retried this episode's production. */
export async function autopilotRetryCount(episodeId: string): Promise<number> {
  return prisma.jobRun.count({ where: { episodeId, idempotencyKey: { startsWith: AUTOPILOT_KEYS.retryPrefix(episodeId) } } });
}

/** What autopilot is doing for a channel, in the terms the channel page shows the creator. */
export async function getAutopilotStatus(channelId: string): Promise<AutopilotStatus> {
  const channel = await prisma.channel.findUniqueOrThrow({ where: { id: channelId }, include: { user: { select: { id: true, role: true } } } });
  const allowance = await getAutopilotAllowance(channel.user);
  const used = allowance ? await countVideosSince(channel.userId, allowance.periodStart) : 0;
  const quota = allowance ? { used, limit: allowance.limit, periodEnd: allowance.periodEnd.toISOString() } : null;

  const base: AutopilotStatus = {
    mode: channel.approvalMode,
    state: "OFF",
    nextVideoAt: null,
    producing: null,
    heldForReview: [],
    publishFailed: [],
    productionFailed: [],
    quota,
  };
  if (channel.approvalMode !== "AUTOPILOT") return base;
  if (channel.status !== "ACTIVE" || channel.deletedAt) return { ...base, state: "NOT_READY" };

  const [producing, ready, failed, account] = await Promise.all([
    prisma.episode.findFirst({ where: { channelId, deletedAt: null, status: { in: IN_PRODUCTION_STATUSES } }, select: { id: true, title: true }, orderBy: { updatedAt: "desc" } }),
    prisma.episode.findMany({
      where: { channelId, deletedAt: null, status: "READY" },
      select: { id: true, title: true, qualityReviews: { orderBy: { createdAt: "desc" }, take: 1, select: { overallScore: true, riskCategories: true } }, jobRuns: { where: { jobType: "PUBLISH_VIDEO" }, select: { id: true }, take: 1 } },
    }),
    prisma.episode.findMany({ where: { channelId, deletedAt: null, status: "FAILED", productionStartedAt: { not: null } }, select: { id: true, title: true } }),
    findPublishableYouTubeAccount(channelId),
  ]);

  const ref = (e: AutopilotEpisodeRef) => ({ id: e.id, title: e.title });
  base.heldForReview = ready.filter((e) => e.jobRuns.length === 0 && !passesQualityGate(e.qualityReviews[0] ?? null)).map(ref);
  base.publishFailed = ready.filter((e) => e.jobRuns.length > 0).map(ref);
  const failedCounts = await Promise.all(failed.map((e) => autopilotRetryCount(e.id)));
  base.productionFailed = failed.filter((_, i) => failedCounts[i]! >= AUTOPILOT_MAX_RETRIES).map(ref);
  base.producing = producing ? ref(producing) : null;

  if (!allowance) return { ...base, state: "NEEDS_PLAN" };
  if (!account) return { ...base, state: "NEEDS_YOUTUBE" };
  if (producing) return { ...base, state: "PRODUCING" };
  const next = nextAutopilotSlot(allowance, used);
  if (!next) return { ...base, state: "QUOTA_USED", nextVideoAt: allowance.periodEnd.toISOString() };
  if ((await checkSpendGuard(channel.userId)).blocked) return { ...base, state: "ON_HOLD" };
  return { ...base, state: "WAITING", nextVideoAt: next.toISOString() };
}

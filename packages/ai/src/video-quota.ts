import { Prisma, prisma } from "@channelbase/database";
import type { AutopilotAllowance } from "@channelbase/shared";

/** A monthly renewal charge can be reported a little after the period it pays for ends. */
const RENEWAL_GRACE_MS = 3 * 24 * 60 * 60 * 1000;

/** Videos an admin's channels may make on autopilot each calendar month without a plan (for testing). */
export const ADMIN_AUTOPILOT_VIDEOS_PER_MONTH = 4;

type Db = Prisma.TransactionClient;

export class VideoQuotaError extends Error {
  constructor(
    message: string,
    readonly code: "SUBSCRIPTION_REQUIRED" | "VIDEO_LIMIT_REACHED",
  ) {
    super(message);
    this.name = "VideoQuotaError";
  }
}

/** The subscription whose plan currently lets the user produce videos, if any. */
export function getCurrentSubscription(userId: string, db: Db = prisma) {
  const now = Date.now();
  return db.subscription.findFirst({
    where: {
      userId,
      OR: [
        { status: "ACTIVE", currentPeriodEnd: { gt: new Date(now - RENEWAL_GRACE_MS) } },
        // Cancelling stops the renewals but keeps what was already paid for until the period ends.
        { status: "CANCELED", currentPeriodEnd: { gt: new Date(now) } },
      ],
    },
    include: { plan: true },
    orderBy: { createdAt: "desc" },
  });
}

export function countVideosSince(userId: string, since: Date, db: Db = prisma) {
  return db.episode.count({ where: { channel: { userId }, productionStartedAt: { gte: since } } });
}

export async function getVideoQuota(userId: string) {
  const subscription = await getCurrentSubscription(userId);
  if (!subscription || subscription.plan.videosPerMonth === 0) return null;
  const used = await countVideosSince(userId, subscription.currentPeriodStart);
  const limit = subscription.plan.videosPerMonth;
  return {
    used,
    limit,
    remaining: Math.max(0, limit - used),
    planName: subscription.plan.name,
    status: subscription.status,
    periodEnd: subscription.currentPeriodEnd,
  };
}

/**
 * The videos autopilot may make for this user in the current period: the plan's allowance, or,
 * for an admin without a plan, a small calendar-month allowance so the owner can test it.
 */
export async function getAutopilotAllowance(user: { id: string; role: string }, now = new Date()): Promise<AutopilotAllowance | null> {
  const subscription = await getCurrentSubscription(user.id);
  if (subscription && subscription.plan.videosPerMonth > 0) {
    return { periodStart: subscription.currentPeriodStart, periodEnd: subscription.currentPeriodEnd, limit: subscription.plan.videosPerMonth };
  }
  if (user.role === "ADMIN") {
    const periodStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
    const periodEnd = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
    return { periodStart, periodEnd, limit: ADMIN_AUTOPILOT_VIDEOS_PER_MONTH };
  }
  return null;
}

/**
 * Counts an episode against its owner's monthly video quota the first time it goes into
 * production; retrying a failed episode is free. Everything before that (building the
 * channel, brand, logo, characters, content plan) needs no plan. Throws VideoQuotaError.
 */
export async function claimVideoForEpisode(episode: { id: string; productionStartedAt: Date | null; channel: { userId: string } }) {
  if (episode.productionStartedAt) return;
  const userId = episode.channel.userId;

  await prisma.$transaction(async (tx) => {
    const subscription = await getCurrentSubscription(userId, tx);
    if (!subscription || subscription.plan.videosPerMonth === 0) {
      throw new VideoQuotaError("Choose a plan to start producing videos.", "SUBSCRIPTION_REQUIRED");
    }
    // Serializes claims against the same subscription, so two quick clicks can't both take the last video.
    await tx.$queryRaw`SELECT "id" FROM "Subscription" WHERE "id" = ${subscription.id} FOR UPDATE`;

    const current = await tx.episode.findUniqueOrThrow({ where: { id: episode.id }, select: { productionStartedAt: true } });
    if (current.productionStartedAt) return;

    const used = await countVideosSince(userId, subscription.currentPeriodStart, tx);
    if (used >= subscription.plan.videosPerMonth) {
      const renewsOn = subscription.currentPeriodEnd.toISOString().slice(0, 10);
      throw new VideoQuotaError(
        `You've used all ${subscription.plan.videosPerMonth} videos of your ${subscription.plan.name} plan for this period (renews ${renewsOn}). Upgrade to keep producing.`,
        "VIDEO_LIMIT_REACHED",
      );
    }
    await tx.episode.update({ where: { id: episode.id }, data: { productionStartedAt: new Date() } });
  });
}

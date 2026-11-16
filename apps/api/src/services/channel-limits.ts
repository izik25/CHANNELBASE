import { prisma } from "@channelbase/database";
import { realProvidersEnabled } from "@channelbase/config";
import { HttpError } from "../plugins/error-handler.js";
import { recordAuditLog } from "../lib/audit.js";
import { getCurrentSubscription } from "./subscription-service.js";

/** Building a channel runs real AI (spec, brand, characters, art), so it's capped per account. */
export const CHANNEL_LIMIT_WITHOUT_PLAN = 1;
export const CHANNEL_LIMIT_WITH_PLAN = 5;

/**
 * Free builds allowed from one network (IP) across all accounts, so signing up again with a new
 * email doesn't hand out another free channel. Above 1 so a household or office sharing an IP
 * still works; there's no email verification yet to tie accounts to a person.
 */
export const FREE_BUILDS_PER_NETWORK = 2;
const FREE_BUILD_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;
const FREE_BUILD_ACTION = "channel.free_build";

/** Throws 402 (opens the plans dialog) when the user can't build another channel. */
export async function assertCanBuildChannel(user: { id: string; role: "USER" | "ADMIN" }, channelId: string, ipAddress?: string): Promise<void> {
  // With mock providers a build costs nothing, so there's nothing to cap.
  if (user.role === "ADMIN" || !realProvidersEnabled()) return;
  const [built, subscription] = await Promise.all([
    // Every channel that ever started a build counts, including ones deleted afterwards, so
    // build → delete → build again can't be used to get unlimited free builds.
    prisma.channel.count({
      where: {
        userId: user.id,
        id: { not: channelId },
        OR: [{ status: { in: ["BUILDING", "ACTIVE", "PAUSED"] } }, { jobRuns: { some: { jobType: "CREATE_CHANNEL" } } }],
      },
    }),
    getCurrentSubscription(user.id),
  ]);
  const hasPlan = Boolean(subscription && subscription.plan.videosPerMonth > 0);
  const limit = hasPlan ? CHANNEL_LIMIT_WITH_PLAN : CHANNEL_LIMIT_WITHOUT_PLAN;
  if (built >= limit) {
    throw hasPlan
      ? new HttpError(409, `Your plan includes up to ${limit} channels.`, "CHANNEL_LIMIT_REACHED")
      : new HttpError(402, "Your first channel is free. Choose a plan to build more channels.", "SUBSCRIPTION_REQUIRED");
  }
  if (hasPlan || !ipAddress) return;

  // Free build: also check the network, then record it against this IP. Retrying the same
  // channel (or this user's own earlier attempt) isn't counted against them.
  const freeBuildsFromNetwork = await prisma.auditLog.count({
    where: {
      action: FREE_BUILD_ACTION,
      ipAddress,
      createdAt: { gte: new Date(Date.now() - FREE_BUILD_WINDOW_MS) },
      NOT: { userId: user.id },
    },
  });
  if (freeBuildsFromNetwork >= FREE_BUILDS_PER_NETWORK) {
    throw new HttpError(402, "A free channel was already built from your network. Choose a plan to build yours.", "SUBSCRIPTION_REQUIRED");
  }
  const alreadyRecorded = await prisma.auditLog.findFirst({ where: { action: FREE_BUILD_ACTION, userId: user.id, ipAddress }, select: { id: true } });
  if (!alreadyRecorded) {
    await recordAuditLog({ userId: user.id, action: FREE_BUILD_ACTION, entityType: "Channel", entityId: channelId, ipAddress });
  }
}

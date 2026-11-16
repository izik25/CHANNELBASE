import { prisma } from "@channelbase/database";
import { realProvidersEnabled } from "@channelbase/config";
import { HttpError } from "../plugins/error-handler.js";
import { getCurrentSubscription } from "./subscription-service.js";

/** Building a channel runs real AI (spec, brand, characters, art), so it's capped per account. */
export const CHANNEL_LIMIT_WITHOUT_PLAN = 1;
export const CHANNEL_LIMIT_WITH_PLAN = 5;

/** Throws 402 (opens the plans dialog) when the user can't build another channel. */
export async function assertCanBuildChannel(user: { id: string; role: "USER" | "ADMIN" }, channelId: string): Promise<void> {
  // With mock providers a build costs nothing, so there's nothing to cap.
  if (user.role === "ADMIN" || !realProvidersEnabled()) return;
  const [built, subscription] = await Promise.all([
    prisma.channel.count({ where: { userId: user.id, id: { not: channelId }, status: { in: ["BUILDING", "ACTIVE"] }, deletedAt: null } }),
    getCurrentSubscription(user.id),
  ]);
  const hasPlan = Boolean(subscription && subscription.plan.videosPerMonth > 0);
  const limit = hasPlan ? CHANNEL_LIMIT_WITH_PLAN : CHANNEL_LIMIT_WITHOUT_PLAN;
  if (built < limit) return;
  throw hasPlan
    ? new HttpError(409, `Your plan includes up to ${limit} channels.`, "CHANNEL_LIMIT_REACHED")
    : new HttpError(402, "Your first channel is free. Choose a plan to build more channels.", "SUBSCRIPTION_REQUIRED");
}

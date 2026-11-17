import { Prisma, prisma } from "@channelbase/database";
import { CreditService, VideoQuotaError, claimVideoForEpisode as claimVideo, getCurrentSubscription, getVideoQuota } from "@channelbase/ai";
import { createLogger } from "@channelbase/logger";
import type { BillingProvider, BillingWebhookEvent } from "@channelbase/providers";
import { activePromotion, discountedPrice, PROMOTION_PAYMENT_GRACE_MS } from "@channelbase/shared";
import { HttpError } from "../plugins/error-handler.js";
import { kickAutopilot } from "../lib/queue.js";

const log = createLogger("api:subscriptions");

const DAY_MS = 24 * 60 * 60 * 1000;

type PaymentSucceededEvent = Extract<BillingWebhookEvent, { type: "payment.succeeded" }>;

/** Same day next month, clamped to the month's last day (Jan 31 → Feb 28). */
export function addMonths(date: Date, months: number): Date {
  const result = new Date(date);
  const day = result.getUTCDate();
  result.setUTCDate(1);
  result.setUTCMonth(result.getUTCMonth() + months);
  const lastDay = new Date(Date.UTC(result.getUTCFullYear(), result.getUTCMonth() + 1, 0)).getUTCDate();
  result.setUTCDate(Math.min(day, lastDay));
  return result;
}

// The quota rules live in @channelbase/ai so the worker's autopilot applies exactly the same ones.
export { getCurrentSubscription, getVideoQuota };

/** Claims a video from the owner's plan; throws 402 with a code the web app opens the plans dialog on. */
export async function claimVideoForEpisode(episode: { id: string; productionStartedAt: Date | null; channel: { userId: string } }) {
  try {
    await claimVideo(episode);
  } catch (err) {
    if (err instanceof VideoQuotaError) throw new HttpError(402, err.message, err.code);
    throw err;
  }
}

/**
 * Applies one successful charge: the first payment of a checkout creates the subscription
 * (replacing any plan the user had before), a renewal starts the next period. Safe to call
 * again with the same payment — the Payment row's unique externalPaymentId makes it a no-op.
 */
export async function applySuccessfulPayment(provider: BillingProvider, event: PaymentSucceededEvent) {
  if (await prisma.payment.findUnique({ where: { externalPaymentId: event.externalPaymentId } })) return;

  let subscription = event.externalSubscriptionId
    ? await prisma.subscription.findUnique({ where: { externalSubscriptionId: event.externalSubscriptionId }, include: { plan: true } })
    : null;
  // A checkout whose first callback carried no recurring id is matched by user + plan instead.
  if (!subscription && event.userId && event.planId) {
    subscription = await prisma.subscription.findFirst({
      where: { userId: event.userId, planId: event.planId, billingProvider: provider.name, externalSubscriptionId: null, status: "ACTIVE" },
      include: { plan: true },
      orderBy: { createdAt: "desc" },
    });
  }

  const now = new Date();
  let superseded: { id: string; externalSubscriptionId: string | null; billingProvider: string }[] = [];
  let userId: string;
  let plan: { id: string; name: string; creditsPerMonth: number };

  try {
    if (subscription) {
      // Renewal. Anchor the new period to the old one so the billing day doesn't drift,
      // unless the charge is far off schedule (e.g. a lapsed subscription reactivated).
      const end = subscription.currentPeriodEnd;
      const start = Math.abs(end.getTime() - now.getTime()) <= 7 * DAY_MS ? end : now;
      ({ userId, plan } = subscription);
      await prisma.$transaction([
        prisma.payment.create({ data: paymentData(provider, event, userId, subscription.id) }),
        prisma.subscription.update({
          where: { id: subscription.id },
          data: {
            status: "ACTIVE",
            currentPeriodStart: start,
            currentPeriodEnd: addMonths(start, 1),
            externalSubscriptionId: subscription.externalSubscriptionId ?? event.externalSubscriptionId,
          },
        }),
      ]);
    } else {
      if (!event.userId || !event.planId) {
        log.warn({ externalPaymentId: event.externalPaymentId }, "payment matches no subscription and names no user/plan — ignoring");
        return;
      }
      const [newPlan, user] = await Promise.all([
        prisma.plan.findUnique({ where: { id: event.planId } }),
        prisma.user.findUnique({ where: { id: event.userId } }),
      ]);
      if (!newPlan || !user) {
        log.error({ externalPaymentId: event.externalPaymentId, userId: event.userId, planId: event.planId }, "payment names an unknown user or plan — not activating");
        return;
      }
      // The amount comes from our own checkout request; a mismatch means it was tampered with.
      // During a sale (plus a day for late callbacks) the sale price is the minimum.
      const minimum = discountedPrice(Number(newPlan.priceUsd), activePromotion(now, PROMOTION_PAYMENT_GRACE_MS));
      if (event.currency.toUpperCase() !== "USD" || event.amount + 0.005 < minimum) {
        log.error({ externalPaymentId: event.externalPaymentId, amount: event.amount, currency: event.currency, planId: newPlan.id }, "payment amount doesn't cover the plan — not activating");
        return;
      }
      userId = user.id;
      plan = newPlan;

      await prisma.$transaction(async (tx) => {
        superseded = await tx.subscription.findMany({
          where: { userId, status: { in: ["ACTIVE", "CANCELED"] }, currentPeriodEnd: { gt: now } },
          select: { id: true, externalSubscriptionId: true, billingProvider: true },
        });
        await tx.subscription.updateMany({ where: { id: { in: superseded.map((s) => s.id) } }, data: { status: "CANCELED", currentPeriodEnd: now } });
        const created = await tx.subscription.create({
          data: {
            userId,
            planId: newPlan.id,
            status: "ACTIVE",
            billingProvider: provider.name,
            externalSubscriptionId: event.externalSubscriptionId,
            currentPeriodStart: now,
            currentPeriodEnd: addMonths(now, 1),
          },
        });
        await tx.payment.create({ data: paymentData(provider, event, userId, created.id) });
      });
    }
  } catch (err) {
    // A concurrent delivery of the same callback got there first.
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") return;
    throw err;
  }

  // Switching plans must stop the old plan's recurring charge, or the user pays for both.
  for (const old of superseded) {
    if (!old.externalSubscriptionId || old.billingProvider !== provider.name) continue;
    await provider.cancelSubscription({ externalSubscriptionId: old.externalSubscriptionId }).catch((err) => {
      log.error({ err, subscriptionId: old.id }, "failed to cancel the replaced subscription's recurring charge — cancel it in the provider dashboard");
    });
  }

  await new CreditService().grant(userId, plan.creditsPerMonth, "SUBSCRIPTION_GRANT", `${plan.name} plan`);
  log.info({ userId, planId: plan.id, externalPaymentId: event.externalPaymentId, renewal: Boolean(subscription) }, "payment applied");
  // A new plan (or a renewed period) means videos are available again; don't wait for the next tick.
  await kickAutopilot();
}

function paymentData(provider: BillingProvider, event: PaymentSucceededEvent, userId: string, subscriptionId: string) {
  return {
    userId,
    subscriptionId,
    billingProvider: provider.name,
    externalPaymentId: event.externalPaymentId,
    amount: event.amount,
    currency: event.currency.toUpperCase(),
  };
}

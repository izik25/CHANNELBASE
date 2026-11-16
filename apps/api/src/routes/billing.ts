import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { prisma } from "@channelbase/database";
import { CreditService } from "@channelbase/ai";
import { env, realProvidersEnabled } from "@channelbase/config";
import { activePromotion, discountedPrice } from "@channelbase/shared";
import { providerRouter } from "../lib/providers.js";
import { HttpError } from "../plugins/error-handler.js";
import { applySuccessfulPayment, getCurrentSubscription, getVideoQuota } from "../services/subscription-service.js";

const checkoutSchema = z.object({ planId: z.string().min(1) });

/** The running sale, as the web app shows it. Checkout applies it on the server, never from the request. */
function publicPromotion() {
  const promotion = activePromotion();
  return promotion ? { id: promotion.id, percentOff: promotion.percentOff, endsAt: promotion.endsAt } : null;
}

export default async function billingRoutes(app: FastifyInstance) {
  // Public: the landing page's pricing section shows these to visitors before they sign up.
  app.get("/billing/plans", async () => ({
    plans: await prisma.plan.findMany({
      where: { videosPerMonth: { gt: 0 } },
      orderBy: { priceUsd: "asc" },
      select: { id: true, name: true, priceUsd: true, videosPerMonth: true, features: true },
    }),
    promotion: publicPromotion(),
  }));

  app.get("/billing", { onRequest: [app.authenticate] }, async (request) => {
    const userId = request.user!.id;
    const [plans, wallet, subscription, videoQuota] = await Promise.all([
      // Plans without a video allowance are legacy rows; they can't be bought anymore.
      prisma.plan.findMany({ where: { videosPerMonth: { gt: 0 } }, orderBy: { priceUsd: "asc" } }),
      new CreditService().getOrCreateWallet(userId),
      getCurrentSubscription(userId),
      getVideoQuota(userId),
    ]);
    // What this subscription actually renews at: a plan bought during a sale keeps its sale price.
    const lastPayment = subscription
      ? await prisma.payment.findFirst({ where: { subscriptionId: subscription.id }, orderBy: { createdAt: "desc" }, select: { amount: true } })
      : null;
    return {
      plans,
      promotion: publicPromotion(),
      creditBalance: Number(wallet.balance),
      subscription: subscription ? { ...subscription, renewalPriceUsd: lastPayment ? Number(lastPayment.amount) : Number(subscription.plan.priceUsd) } : null,
      videoQuota,
      billingProvider: providerRouter.billing.name,
      isMockBilling: providerRouter.billing.isMock,
    };
  });

  app.post("/billing/checkout", { onRequest: [app.authenticate] }, async (request) => {
    const { planId } = checkoutSchema.parse(request.body);
    const plan = await prisma.plan.findUnique({ where: { id: planId } });
    if (!plan || plan.videosPerMonth === 0) throw new HttpError(404, "Plan not found.");

    const user = await prisma.user.findUniqueOrThrow({ where: { id: request.user!.id } });
    // A free mock plan is harmless while generation is mocked too, but with real AI providers it
    // would hand anyone paid video production for nothing.
    if (providerRouter.billing.isMock && realProvidersEnabled() && env.NODE_ENV === "production" && !env.ALLOW_MOCK_BILLING && user.role !== "ADMIN") {
      throw new HttpError(503, "Payments are opening soon — plans can't be purchased just yet.", "PAYMENTS_UNAVAILABLE");
    }
    const current = await getCurrentSubscription(user.id);
    if (current?.status === "ACTIVE" && current.planId === plan.id) throw new HttpError(409, `You're already on the ${plan.name} plan.`);

    // A sale price is locked in: PayPlus charges this same amount on every renewal.
    const price = discountedPrice(Number(plan.priceUsd), activePromotion());
    const session = await providerRouter.billing.createCheckoutSession({
      userId: user.id,
      userEmail: user.email,
      userName: user.name ?? undefined,
      planId: plan.id,
      planName: plan.name,
      priceUsd: price,
      // The payment page runs inside the web app's checkout dialog; /billing/complete tells it the outcome.
      successUrl: `${env.APP_URL}/billing/complete?status=success`,
      cancelUrl: `${env.APP_URL}/billing/complete?status=cancelled`,
      webhookUrl: `${env.API_URL}/billing/webhook`,
    });

    // MockBillingProvider has no real payment step to wait on, so the charge "succeeds" right away.
    if (providerRouter.billing.isMock) {
      await applySuccessfulPayment(providerRouter.billing, {
        type: "payment.succeeded",
        externalPaymentId: session.sessionId,
        externalSubscriptionId: session.sessionId,
        userId: user.id,
        planId: plan.id,
        amount: price,
        currency: "USD",
      });
    }

    return { checkoutUrl: session.checkoutUrl, completed: providerRouter.billing.isMock, priceUsd: price };
  });

  app.post("/billing/cancel", { onRequest: [app.authenticate] }, async (request) => {
    const subscription = await getCurrentSubscription(request.user!.id);
    if (!subscription || subscription.status !== "ACTIVE") throw new HttpError(404, "No active subscription to cancel.");
    if (subscription.externalSubscriptionId && subscription.billingProvider === providerRouter.billing.name) {
      await providerRouter.billing.cancelSubscription({ externalSubscriptionId: subscription.externalSubscriptionId });
    }
    // Renewals stop; the videos already paid for stay usable until currentPeriodEnd.
    await prisma.subscription.update({ where: { id: subscription.id }, data: { status: "CANCELED" } });
    return { ok: true, accessUntil: subscription.currentPeriodEnd };
  });

  // Stripe and PayPlus both sign the unparsed request body — see app.ts's content-type
  // parser, which stashes it on request.rawBody before JSON-parsing request.body.
  app.post("/billing/webhook", async (request, reply) => {
    const event = await providerRouter.billing.parseWebhookEvent({ payload: request.rawBody ?? "", headers: request.headers });
    if (!event) return reply.send({ received: true });

    if (event.type === "payment.succeeded") {
      await applySuccessfulPayment(providerRouter.billing, event);
    } else if (event.type === "subscription.created" || event.type === "subscription.updated") {
      await prisma.subscription.upsert({
        where: { externalSubscriptionId: event.externalSubscriptionId },
        update: { status: "ACTIVE" },
        create: {
          userId: event.userId,
          planId: event.planId,
          status: "ACTIVE",
          billingProvider: "stripe",
          externalSubscriptionId: event.externalSubscriptionId,
          currentPeriodEnd: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
        },
      }).catch(() => undefined);
    } else if (event.type === "subscription.canceled") {
      await prisma.subscription.updateMany({ where: { externalSubscriptionId: event.externalSubscriptionId }, data: { status: "CANCELED" } });
    }

    return reply.send({ received: true });
  });
}

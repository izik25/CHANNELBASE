import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { Prisma, prisma } from "@channelbase/database";
import { META_EVENTS, sendMetaEvent, type MetaServerEvent } from "../lib/meta-capi.js";
import { activePromotion, discountedPrice } from "@channelbase/shared";
import { getCurrentSubscription } from "../services/subscription-service.js";

/**
 * Sent only when the visitor allowed advertising cookies: the browser Pixel fired the same
 * event with this id, so Meta keeps one of the two.
 */
const trackingSchema = z.object({
  eventId: z.string().min(8).max(64),
  eventSourceUrl: z.string().url().max(2048),
  fbp: z.string().max(200).optional(),
  fbc: z.string().max(500).optional(),
});

const waitlistSchema = z.object({
  email: z.string().trim().toLowerCase().email().max(254),
  source: z
    .string()
    .regex(/^[a-z0-9_-]{1,40}$/)
    .default("founding_100"),
  prompt: z.string().trim().max(2000).optional(),
  locale: z.string().max(10).optional(),
  tracking: trackingSchema.optional(),
});

const metaEventSchema = trackingSchema.extend({
  eventName: z.enum(META_EVENTS),
  planId: z.string().max(64).optional(),
  method: z.enum(["email", "google"]).optional(),
});

function requestContext(request: FastifyRequest) {
  const userAgent = request.headers["user-agent"];
  return { ipAddress: request.ip, userAgent: typeof userAgent === "string" ? userAgent.slice(0, 500) : undefined };
}

/** Strips query string and fragment: event URLs must never carry tokens or other personal data. */
function cleanUrl(raw: string): string {
  const url = new URL(raw);
  return `${url.origin}${url.pathname}`;
}

export default async function marketingRoutes(app: FastifyInstance) {
  // Founding-member list on the landing page. Public; throttled per IP.
  app.post("/waitlist", { config: { rateLimit: { max: 10, timeWindow: "1 hour" } } }, async (request) => {
    const body = waitlistSchema.parse(request.body);

    let created = true;
    try {
      await prisma.waitlistSignup.create({
        data: { email: body.email, source: body.source, prompt: body.prompt || null, locale: body.locale ?? null },
      });
    } catch (err) {
      if (!(err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002")) throw err;
      created = false;
    }

    // Lead is counted once per address, not on every re-submit.
    if (created && body.tracking) {
      void sendMetaEvent({
        eventName: "Lead",
        eventId: body.tracking.eventId,
        eventSourceUrl: cleanUrl(body.tracking.eventSourceUrl),
        email: body.email,
        fbp: body.tracking.fbp,
        fbc: body.tracking.fbc,
        customData: { content_name: `${body.source}_waitlist` },
        ...requestContext(request),
      });
    }

    return { ok: true, alreadyJoined: !created };
  });

  /**
   * Server half of the Meta Pixel (Conversions API). The browser calls this only after the
   * visitor allowed advertising cookies. Money values are looked up here, never taken from the
   * request, and a Purchase is only reported for a payment that really happened.
   */
  app.post("/events/meta", { onRequest: [app.identify], config: { rateLimit: { max: 120, timeWindow: "1 minute" } } }, async (request, reply) => {
    const body = metaEventSchema.parse(request.body);
    const user = request.user ? await prisma.user.findUnique({ where: { id: request.user.id }, select: { id: true, email: true } }) : null;

    const event: MetaServerEvent = {
      eventName: body.eventName,
      eventId: body.eventId,
      eventSourceUrl: cleanUrl(body.eventSourceUrl),
      email: user?.email,
      externalId: user?.id,
      fbp: body.fbp,
      fbc: body.fbc,
      ...requestContext(request),
    };

    switch (body.eventName) {
      case "PageView":
        break;
      case "Lead":
        // Leads are reported by POST /waitlist, which knows whether the address is new.
        return reply.code(204).send();
      case "CompleteRegistration":
        if (!user) return reply.code(204).send();
        event.customData = { status: "complete", ...(body.method ? { registration_method: body.method } : {}) };
        break;
      case "InitiateCheckout": {
        const plan = body.planId ? await prisma.plan.findUnique({ where: { id: body.planId } }) : null;
        if (!plan) return reply.code(204).send();
        event.customData = { currency: "USD", value: discountedPrice(Number(plan.priceUsd), activePromotion()), content_name: plan.name, content_ids: [plan.id], content_type: "product" };
        break;
      }
      case "Purchase": {
        if (!user) return reply.code(204).send();
        const subscription = await getCurrentSubscription(user.id);
        if (!subscription || subscription.status !== "ACTIVE" || (body.planId && subscription.planId !== body.planId)) return reply.code(204).send();
        const payment = await prisma.payment.findFirst({ where: { subscriptionId: subscription.id }, orderBy: { createdAt: "desc" } });
        if (!payment) return reply.code(204).send();
        event.customData = {
          currency: payment.currency,
          value: Number(payment.amount),
          content_name: subscription.plan.name,
          content_ids: [subscription.planId],
          content_type: "product",
          order_id: payment.id,
        };
        break;
      }
    }

    void sendMetaEvent(event);
    return reply.code(202).send({ ok: true });
  });
}

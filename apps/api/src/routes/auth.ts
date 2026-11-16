import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import crypto from "node:crypto";
import { env } from "@channelbase/config";
import { prisma, type User } from "@channelbase/database";
import { CreditService } from "@channelbase/ai";
import { hashPassword, verifyPassword } from "../lib/password.js";
import { signAccessToken } from "../lib/jwt.js";
import { HttpError } from "../plugins/error-handler.js";
import { recordAuditLog } from "../lib/audit.js";
import { exchangeGoogleCode, googleAuthorizationUrl, isGoogleConfigured, type GoogleIdentity } from "../lib/social-login.js";
import { OAUTH_STATE_TTL_SECONDS, oauthCookieAttrs, readCookie } from "../lib/oauth-state.js";
import { getVideoQuota } from "../services/subscription-service.js";

const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const SIGNUP_BONUS_CREDITS = 200;
const OAUTH_STATE_COOKIE = "cb_oauth_state";
const OAUTH_STATE_COOKIE_ATTRS = oauthCookieAttrs();

const registerSchema = z.object({
  email: z.string().email(),
  password: z.string().min(8, "Password must be at least 8 characters."),
  name: z.string().min(1).optional(),
});

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

async function createSession(userId: string, role: "USER" | "ADMIN", userAgent?: string, ipAddress?: string) {
  const tokenHash = crypto.randomBytes(24).toString("hex");
  const session = await prisma.session.create({
    data: { userId, tokenHash, userAgent, ipAddress, expiresAt: new Date(Date.now() + SESSION_TTL_MS) },
  });
  const accessToken = signAccessToken({ sub: userId, role, sessionId: session.id });
  return accessToken;
}

async function createUser(data: { email: string; passwordHash?: string; name?: string | null; googleId?: string }, ipAddress?: string) {
  const user = await prisma.user.create({ data });
  await new CreditService().grant(user.id, SIGNUP_BONUS_CREDITS, "SUBSCRIPTION_GRANT", "Welcome credits");
  await recordAuditLog({ userId: user.id, action: "user.register", entityType: "User", entityId: user.id, ipAddress, metadata: { via: data.googleId ? "google" : "password" } });
  return user;
}

/**
 * Resolves a verified Google identity to a user: an already-linked account, else an
 * existing account with the same (Google-verified) email, which gets linked, else
 * a brand-new account.
 */
async function findOrCreateGoogleUser(identity: GoogleIdentity, ipAddress?: string): Promise<{ user: User; created: boolean }> {
  const linked = await prisma.user.findUnique({ where: { googleId: identity.googleId } });
  if (linked) return { user: linked, created: false };

  if (!identity.email || !identity.emailVerified) {
    throw new HttpError(400, "Your Google account has no verified email address.");
  }
  const email = identity.email.toLowerCase();
  const existing = await prisma.user.findUnique({ where: { email } });
  if (existing) {
    const user = await prisma.user.update({ where: { id: existing.id }, data: { googleId: identity.googleId, name: existing.name ?? identity.name } });
    return { user, created: false };
  }
  return { user: await createUser({ email, name: identity.name, googleId: identity.googleId }, ipAddress), created: true };
}

export default async function authRoutes(app: FastifyInstance) {
  // Each account can build one channel on real AI for free, so mass sign-ups are throttled per IP.
  app.post("/auth/register", { config: { rateLimit: { max: 5, timeWindow: "1 hour" } } }, async (request, reply) => {
    const body = registerSchema.parse(request.body);
    const existing = await prisma.user.findUnique({ where: { email: body.email } });
    if (existing) throw new HttpError(409, "An account with this email already exists.");

    const passwordHash = await hashPassword(body.password);
    const user = await createUser({ email: body.email, passwordHash, name: body.name }, request.ip);

    const accessToken = await createSession(user.id, user.role, request.headers["user-agent"], request.ip);
    return reply.code(201).send({ accessToken, user: { id: user.id, email: user.email, name: user.name, role: user.role } });
  });

  app.post("/auth/login", async (request, reply) => {
    const body = loginSchema.parse(request.body);
    const user = await prisma.user.findUnique({ where: { email: body.email } });
    if (!user?.passwordHash || !(await verifyPassword(body.password, user.passwordHash))) {
      throw new HttpError(401, "Invalid email or password.");
    }

    const accessToken = await createSession(user.id, user.role, request.headers["user-agent"], request.ip);
    await recordAuditLog({ userId: user.id, action: "user.login", entityType: "User", entityId: user.id, ipAddress: request.ip });
    return reply.send({ accessToken, user: { id: user.id, email: user.email, name: user.name, role: user.role } });
  });

  app.post("/auth/logout", { onRequest: [app.authenticate] }, async (request, reply) => {
    await prisma.session.delete({ where: { id: request.user!.sessionId } }).catch(() => undefined);
    return reply.send({ ok: true });
  });

  app.get("/auth/me", { onRequest: [app.authenticate] }, async (request, reply) => {
    const [user, wallet, videoQuota] = await Promise.all([
      prisma.user.findUniqueOrThrow({ where: { id: request.user!.id } }),
      new CreditService().getOrCreateWallet(request.user!.id),
      getVideoQuota(request.user!.id),
    ]);
    return reply.send({
      id: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
      creditBalance: Number(wallet.balance),
      createdAt: user.createdAt,
      videoQuota,
    });
  });

  /** Which social sign-in buttons the web app should show. */
  app.get("/auth/providers", async () => ({ google: isGoogleConfigured() }));

  app.get("/auth/google/start", async (_request, reply) => {
    if (!isGoogleConfigured()) {
      return reply.redirect(`${env.APP_URL}/login?oauth_error=${encodeURIComponent("Google sign-in is not configured.")}`);
    }
    // Bind the OAuth `state` to this browser via a cookie (login-CSRF protection).
    const state = crypto.randomBytes(24).toString("hex");
    reply.header("Set-Cookie", `${OAUTH_STATE_COOKIE}=${state}; ${OAUTH_STATE_COOKIE_ATTRS}; SameSite=Lax; Max-Age=${OAUTH_STATE_TTL_SECONDS}`);
    return reply.redirect(googleAuthorizationUrl(state));
  });

  app.get("/auth/google/callback", async (request, reply) => {
    const { code, state, error } = request.query as { code?: string; state?: string; error?: string };
    reply.header("Set-Cookie", `${OAUTH_STATE_COOKIE}=; ${OAUTH_STATE_COOKIE_ATTRS}; Max-Age=0`);
    const fail = (message: string) => reply.redirect(`${env.APP_URL}/login?oauth_error=${encodeURIComponent(message)}`);

    // The user cancelled on Google's consent screen.
    if (error) return fail("Sign-in was cancelled.");

    const expectedState = readCookie(request, OAUTH_STATE_COOKIE);
    if (!code || !state || !expectedState || state !== expectedState) {
      return fail("Sign-in session expired. Please try again.");
    }

    try {
      const identity = await exchangeGoogleCode(code, expectedState);
      const { user, created } = await findOrCreateGoogleUser(identity, request.ip);
      const accessToken = await createSession(user.id, user.role, request.headers["user-agent"], request.ip);
      await recordAuditLog({ userId: user.id, action: "user.login", entityType: "User", entityId: user.id, ipAddress: request.ip, metadata: { via: "google" } });
      // Token goes in the URL fragment so it never reaches server logs or Referer headers.
      // `new=1` lets the web app count a Google sign-up (not a sign-in) for ads/analytics measurement.
      return reply.redirect(`${env.APP_URL}/auth/callback#token=${encodeURIComponent(accessToken)}${created ? "&new=1" : ""}`);
    } catch (err) {
      if (err instanceof HttpError) return fail(err.message);
      request.log.error({ err }, "google sign-in failed");
      return fail("Sign-in failed. Please try again.");
    }
  });
}

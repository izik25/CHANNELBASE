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
import { SESSION_TTL_SECONDS, clearSessionCookie, setSessionCookie } from "../lib/session-cookie.js";
import { getVideoQuota } from "../services/subscription-service.js";
import { emailConfigured, sendEmail } from "../lib/mailer.js";
import { EMAIL_LOCALES, passwordResetEmail, type EmailLocale } from "../lib/password-reset-email.js";
import { emailVerificationEmail } from "../lib/email-verification-email.js";

const SESSION_TTL_MS = SESSION_TTL_SECONDS * 1000;
const SIGNUP_BONUS_CREDITS = 200;
const OAUTH_STATE_COOKIE = "cb_oauth_state";
const OAUTH_STATE_COOKIE_ATTRS = oauthCookieAttrs();

const registerSchema = z.object({
  email: z.string().trim().toLowerCase().email().max(254),
  // bcrypt only reads the first 72 bytes; the cap also keeps hashing cheap to request.
  password: z.string().min(8, "Password must be at least 8 characters.").max(200),
  name: z.string().trim().min(1).max(100).optional(),
  locale: z.enum(EMAIL_LOCALES).optional(),
});

/** A confirm-your-email link works for two days. */
const VERIFY_TTL_MS = 2 * 24 * 60 * 60 * 1000;
const VERIFY_LINK_INVALID = "This confirmation link is invalid or has expired. Send a new one from your dashboard.";

const verifySchema = z.object({ token: z.string().min(20).max(200) });
const resendSchema = z.object({ locale: z.enum(EMAIL_LOCALES).optional() });

/** A reset link works for an hour. */
const RESET_TTL_MS = 60 * 60 * 1000;
const RESET_LINK_INVALID = "This reset link is invalid or has expired. Request a new one.";

const forgotSchema = z.object({
  email: z.string().trim().email().max(254),
  locale: z.enum(EMAIL_LOCALES).optional(),
});

const resetSchema = z.object({
  token: z.string().min(20).max(200),
  password: z.string().min(8, "Password must be at least 8 characters.").max(200),
});

const sha256 = (value: string) => crypto.createHash("sha256").update(value).digest("hex");

const loginSchema = z.object({
  email: z.string().trim().email().max(254),
  password: z.string().min(1).max(200),
});

/** Compared against when no account matches, so a wrong email takes as long as a wrong password. */
let dummyPasswordHash: Promise<string> | undefined;
function timingDummyHash(): Promise<string> {
  dummyPasswordHash ??= hashPassword(crypto.randomBytes(16).toString("hex"));
  return dummyPasswordHash;
}

/** Emails are stored lowercased now, but older accounts may not be: prefer an exact match, then any casing. */
async function findUserByEmail(email: string) {
  return (
    (await prisma.user.findUnique({ where: { email } })) ??
    (await prisma.user.findFirst({ where: { email: { equals: email, mode: "insensitive" } }, orderBy: { createdAt: "asc" } }))
  );
}

async function createSession(userId: string, role: "USER" | "ADMIN", userAgent?: string, ipAddress?: string) {
  const tokenHash = crypto.randomBytes(24).toString("hex");
  const session = await prisma.session.create({
    data: { userId, tokenHash, userAgent, ipAddress, expiresAt: new Date(Date.now() + SESSION_TTL_MS) },
  });
  const accessToken = signAccessToken({ sub: userId, role, sessionId: session.id });
  return accessToken;
}

/**
 * Emails a fresh single-use confirmation link (voiding older ones). Not awaited by callers that
 * must answer quickly; failures are logged, and the user can ask for another link.
 */
async function sendVerificationEmail(user: { id: string; email: string }, locale: EmailLocale): Promise<void> {
  const token = crypto.randomBytes(32).toString("base64url");
  await prisma.$transaction([
    prisma.emailVerificationToken.updateMany({ where: { userId: user.id, usedAt: null }, data: { usedAt: new Date() } }),
    prisma.emailVerificationToken.create({ data: { userId: user.id, tokenHash: sha256(token), expiresAt: new Date(Date.now() + VERIFY_TTL_MS) } }),
  ]);
  // In the fragment, so the token never reaches server logs or Referer headers.
  await sendEmail({ to: user.email, ...emailVerificationEmail(locale, `${env.APP_URL}/verify-email#token=${token}`) });
}

async function createUser(data: { email: string; passwordHash?: string; name?: string | null; googleId?: string; emailVerifiedAt?: Date }, ipAddress?: string) {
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
  if (linked?.deletedAt) throw new HttpError(403, "This account has been closed.");
  if (linked) return { user: linked, created: false };

  if (!identity.email || !identity.emailVerified) {
    throw new HttpError(400, "Your Google account has no verified email address.");
  }
  const email = identity.email.toLowerCase();
  const existing = await findUserByEmail(email);
  if (existing?.deletedAt) throw new HttpError(403, "This account has been closed.");
  if (existing) {
    // Anyone could have registered this address with a password before its real owner arrived
    // (and older accounts never confirmed their email). Google just proved who owns it: drop the password and
    // sign out every other session, so a squatter can't keep a way into the owner's account.
    // (The owner can set a password again with "Forgot password?".)
    const [user] = await prisma.$transaction([
      prisma.user.update({ where: { id: existing.id }, data: { googleId: identity.googleId, name: existing.name ?? identity.name, passwordHash: null, emailVerifiedAt: existing.emailVerifiedAt ?? new Date() } }),
      prisma.session.deleteMany({ where: { userId: existing.id } }),
    ]);
    await recordAuditLog({ userId: existing.id, action: "user.google_linked", entityType: "User", entityId: existing.id, ipAddress, metadata: { hadPassword: Boolean(existing.passwordHash) } });
    return { user, created: false };
  }
  return { user: await createUser({ email, name: identity.name, googleId: identity.googleId, emailVerifiedAt: new Date() }, ipAddress), created: true };
}

export default async function authRoutes(app: FastifyInstance) {
  // Each account can build one channel on real AI for free, so mass sign-ups are throttled per IP.
  app.post("/auth/register", { config: { rateLimit: { max: 5, timeWindow: "1 hour" } } }, async (request, reply) => {
    const body = registerSchema.parse(request.body);
    const existing = await findUserByEmail(body.email);
    if (existing) throw new HttpError(409, "An account with this email already exists.");

    const passwordHash = await hashPassword(body.password);
    const user = await createUser({ email: body.email, passwordHash, name: body.name }, request.ip);
    if (emailConfigured()) {
      void sendVerificationEmail(user, body.locale ?? "en").catch((err: Error) =>
        request.log.error({ err: err.message, userId: user.id }, "verification email failed"),
      );
    }

    setSessionCookie(reply, await createSession(user.id, user.role, request.headers["user-agent"], request.ip));
    return reply.code(201).send({ user: { id: user.id, email: user.email, name: user.name, role: user.role } });
  });

  // Password guessing is throttled per IP (the global limit alone would allow ~12,000 tries an hour).
  app.post("/auth/login", { config: { rateLimit: { max: 10, timeWindow: "15 minutes" } } }, async (request, reply) => {
    const body = loginSchema.parse(request.body);
    const user = await findUserByEmail(body.email);
    const passwordOk = await verifyPassword(body.password, user?.passwordHash ?? (await timingDummyHash()));
    if (!user?.passwordHash || !passwordOk || user.deletedAt) {
      throw new HttpError(401, "Invalid email or password.");
    }

    setSessionCookie(reply, await createSession(user.id, user.role, request.headers["user-agent"], request.ip));
    await recordAuditLog({ userId: user.id, action: "user.login", entityType: "User", entityId: user.id, ipAddress: request.ip });
    return reply.send({ user: { id: user.id, email: user.email, name: user.name, role: user.role } });
  });

  // Clears the cookie even when the session is already gone, so a stale cookie can't linger.
  app.post("/auth/logout", async (request, reply) => {
    await app.identify(request);
    if (request.user) await prisma.session.delete({ where: { id: request.user.sessionId } }).catch(() => undefined);
    clearSessionCookie(reply);
    return reply.send({ ok: true });
  });

  /**
   * One-time move for browsers signed in before sessions moved to a cookie: the web app sends the
   * token it still has in localStorage as a Bearer header, gets the cookie, and deletes its copy.
   */
  app.post("/auth/session", { onRequest: [app.authenticate] }, async (request, reply) => {
    const header = request.headers.authorization;
    if (header?.startsWith("Bearer ")) setSessionCookie(reply, header.slice("Bearer ".length));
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
      // Without email sending nobody could confirm, so the requirement is off (plugins/auth.ts).
      emailVerified: Boolean(user.emailVerifiedAt) || !emailConfigured(),
      creditBalance: Number(wallet.balance),
      createdAt: user.createdAt,
      videoQuota,
    });
  });

  /** Which social sign-in buttons the web app should show. */
  app.get("/auth/providers", async () => ({ google: isGoogleConfigured(), passwordReset: emailConfigured() }));

  /**
   * "Forgot password": emails a single-use link when the address has an account. The answer is the
   * same either way, so it can't be used to find out who is registered.
   */
  app.post("/auth/forgot-password", { config: { rateLimit: { max: 5, timeWindow: "1 hour" } } }, async (request) => {
    const body = forgotSchema.parse(request.body);
    if (!emailConfigured()) throw new HttpError(503, "Password reset is not available right now.", "EMAIL_UNAVAILABLE");

    const user = await prisma.user.findFirst({ where: { email: { equals: body.email, mode: "insensitive" }, deletedAt: null } });
    if (user) {
      const token = crypto.randomBytes(32).toString("base64url");
      await prisma.$transaction([
        // A new link voids any older unused ones.
        prisma.passwordResetToken.updateMany({ where: { userId: user.id, usedAt: null }, data: { usedAt: new Date() } }),
        prisma.passwordResetToken.create({ data: { userId: user.id, tokenHash: sha256(token), expiresAt: new Date(Date.now() + RESET_TTL_MS) } }),
      ]);
      // In the fragment, so the token never reaches server logs or Referer headers.
      const link = `${env.APP_URL}/reset-password#token=${token}`;
      // Not awaited: the response takes the same time whether or not the account exists.
      void sendEmail({ to: user.email, ...passwordResetEmail(body.locale ?? "en", link) }).catch((err: Error) =>
        request.log.error({ err: err.message, userId: user.id }, "password reset email failed"),
      );
      await recordAuditLog({ userId: user.id, action: "user.password_reset_requested", entityType: "User", entityId: user.id, ipAddress: request.ip });
    }
    return { ok: true };
  });

  /** Sets a new password from a reset link, then signs the account out everywhere. */
  app.post("/auth/reset-password", { config: { rateLimit: { max: 10, timeWindow: "1 hour" } } }, async (request, reply) => {
    const body = resetSchema.parse(request.body);
    const record = await prisma.passwordResetToken.findUnique({ where: { tokenHash: sha256(body.token) } });
    if (!record || record.usedAt || record.expiresAt < new Date()) throw new HttpError(400, RESET_LINK_INVALID, "RESET_LINK_INVALID");

    const passwordHash = await hashPassword(body.password);
    // Claimed atomically, so one link can't be used twice by two quick submits.
    const claimed = await prisma.passwordResetToken.updateMany({ where: { id: record.id, usedAt: null }, data: { usedAt: new Date() } });
    if (claimed.count === 0) throw new HttpError(400, RESET_LINK_INVALID, "RESET_LINK_INVALID");

    await prisma.$transaction([
      prisma.user.update({ where: { id: record.userId }, data: { passwordHash } }),
      // The reset link reached the inbox, which proves the address too.
      prisma.user.updateMany({ where: { id: record.userId, emailVerifiedAt: null }, data: { emailVerifiedAt: new Date() } }),
      prisma.session.deleteMany({ where: { userId: record.userId } }),
    ]);
    await recordAuditLog({ userId: record.userId, action: "user.password_reset", entityType: "User", entityId: record.userId, ipAddress: request.ip });
    clearSessionCookie(reply);
    return { ok: true };
  });

  /**
   * The link from the confirmation email. Public, since it may be opened in another browser or
   * on a phone where the user isn't signed in.
   */
  app.post("/auth/verify-email", { config: { rateLimit: { max: 20, timeWindow: "1 hour" } } }, async (request) => {
    const body = verifySchema.parse(request.body);
    const record = await prisma.emailVerificationToken.findUnique({ where: { tokenHash: sha256(body.token) } });
    if (!record || record.usedAt || record.expiresAt < new Date()) throw new HttpError(400, VERIFY_LINK_INVALID, "VERIFY_LINK_INVALID");
    const claimed = await prisma.emailVerificationToken.updateMany({ where: { id: record.id, usedAt: null }, data: { usedAt: new Date() } });
    if (claimed.count === 0) throw new HttpError(400, VERIFY_LINK_INVALID, "VERIFY_LINK_INVALID");
    await prisma.user.updateMany({ where: { id: record.userId, emailVerifiedAt: null }, data: { emailVerifiedAt: new Date() } });
    await recordAuditLog({ userId: record.userId, action: "user.email_verified", entityType: "User", entityId: record.userId, ipAddress: request.ip });
    return { ok: true };
  });

  /** "Send the link again" from the dashboard banner. */
  app.post("/auth/resend-verification", { onRequest: [app.authenticate], config: { rateLimit: { max: 5, timeWindow: "1 hour" } } }, async (request) => {
    const body = resendSchema.parse(request.body ?? {});
    if (!emailConfigured()) throw new HttpError(503, "Email is not available right now.", "EMAIL_UNAVAILABLE");
    const user = await prisma.user.findUniqueOrThrow({ where: { id: request.user!.id } });
    if (user.emailVerifiedAt) return { ok: true, alreadyVerified: true };
    try {
      await sendVerificationEmail(user, body.locale ?? "en");
    } catch (err) {
      request.log.error({ err: (err as Error).message, userId: user.id }, "verification email failed");
      throw new HttpError(502, "We couldn't send the email right now. Please try again in a few minutes.", "EMAIL_SEND_FAILED");
    }
    return { ok: true };
  });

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
      setSessionCookie(reply, await createSession(user.id, user.role, request.headers["user-agent"], request.ip));
      await recordAuditLog({ userId: user.id, action: "user.login", entityType: "User", entityId: user.id, ipAddress: request.ip, metadata: { via: "google" } });
      // `new=1` lets the web app count a Google sign-up (not a sign-in) for ads/analytics measurement.
      return reply.redirect(`${env.APP_URL}/auth/callback${created ? "#new=1" : ""}`);
    } catch (err) {
      if (err instanceof HttpError) return fail(err.message);
      request.log.error({ err }, "google sign-in failed");
      return fail("Sign-in failed. Please try again.");
    }
  });
}

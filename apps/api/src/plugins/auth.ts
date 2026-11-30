import fp from "fastify-plugin";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { prisma } from "@channelbase/database";
import { verifyAccessToken } from "../lib/jwt.js";
import { isCrossSiteWrite, readSessionCookie } from "../lib/session-cookie.js";
import { emailConfigured } from "../lib/mailer.js";

export interface AuthenticatedUser {
  id: string;
  role: "USER" | "ADMIN";
  sessionId: string;
  emailVerified: boolean;
}

declare module "fastify" {
  interface FastifyRequest {
    user?: AuthenticatedUser;
  }
}

/**
 * Resolves a session token to its live session. The role and account state come from the
 * database, not the token's claims: a token lives 7 days, and a demoted admin or a deleted
 * account must lose access right away, not when the token expires.
 */
async function resolveUser(token: string): Promise<AuthenticatedUser | null> {
  const claims = verifyAccessToken(token);
  const session = await prisma.session.findUnique({
    where: { id: claims.sessionId },
    select: { id: true, userId: true, expiresAt: true, user: { select: { role: true, deletedAt: true, emailVerifiedAt: true } } },
  });
  if (!session || session.expiresAt < new Date() || session.userId !== claims.sub || session.user.deletedAt) return null;
  return { id: session.userId, role: session.user.role, sessionId: session.id, emailVerified: Boolean(session.user.emailVerifiedAt) };
}

/**
 * The browser app authenticates with the HttpOnly session cookie (lib/session-cookie.ts); other
 * clients may send `Authorization: Bearer`. Tokens in the query string are never accepted: they
 * end up in logs, history and Referer headers.
 */
function readCredential(request: FastifyRequest): { token: string; fromCookie: boolean } | null {
  const header = request.headers.authorization;
  if (header?.startsWith("Bearer ")) return { token: header.slice("Bearer ".length), fromCookie: false };
  const cookie = readSessionCookie(request);
  return cookie ? { token: cookie, fromCookie: true } : null;
}

async function authPlugin(app: FastifyInstance) {
  app.decorateRequest("user", undefined);

  app.decorate("authenticate", async (request: FastifyRequest, reply: FastifyReply) => {
    const credential = readCredential(request);
    if (!credential) return reply.code(401).send({ error: "Not signed in." });
    if (credential.fromCookie && isCrossSiteWrite(request)) {
      return reply.code(403).send({ error: "Request blocked: it did not come from the ChannelBase app." });
    }
    let user: AuthenticatedUser | null;
    try {
      user = await resolveUser(credential.token);
    } catch {
      return reply.code(401).send({ error: "Invalid or expired session." });
    }
    if (!user) return reply.code(401).send({ error: "Session expired or revoked." });
    request.user = user;
  });

  // For public endpoints that do a little more for signed-in callers (e.g. ads measurement
  // matching): sets request.user when a valid session is sent, never rejects.
  app.decorate("identify", async (request: FastifyRequest) => {
    const credential = readCredential(request);
    if (!credential) return;
    try {
      const user = await resolveUser(credential.token);
      if (user) request.user = user;
    } catch {
      // Anonymous then.
    }
  });

  // On routes that spend real AI money: throwaway sign-ups must prove an inbox first. Without
  // email sending configured nobody could verify, so the check is off then.
  app.decorate("requireVerifiedEmail", async (request: FastifyRequest, reply: FastifyReply) => {
    if (!request.user || request.user.emailVerified || request.user.role === "ADMIN" || !emailConfigured()) return;
    return reply.code(403).send({ error: "Confirm your email address first. We sent you a link.", code: "EMAIL_NOT_VERIFIED" });
  });

  app.decorate("requireAdmin", async (request: FastifyRequest, reply: FastifyReply) => {
    if (request.user?.role !== "ADMIN") {
      return reply.code(403).send({ error: "Admin access required." });
    }
  });
}

export default fp(authPlugin, { name: "auth-plugin" });

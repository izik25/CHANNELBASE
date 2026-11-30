import fp from "fastify-plugin";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { prisma } from "@channelbase/database";
import { verifyAccessToken } from "../lib/jwt.js";

export interface AuthenticatedUser {
  id: string;
  role: "USER" | "ADMIN";
  sessionId: string;
}

declare module "fastify" {
  interface FastifyRequest {
    user?: AuthenticatedUser;
  }
}

/**
 * Resolves a bearer token to its live session. The role and account state come from the
 * database, not the token's claims: a token lives 7 days, and a demoted admin or a deleted
 * account must lose access right away, not when the token expires.
 */
async function resolveUser(token: string): Promise<AuthenticatedUser | null> {
  const claims = verifyAccessToken(token);
  const session = await prisma.session.findUnique({
    where: { id: claims.sessionId },
    select: { id: true, userId: true, expiresAt: true, user: { select: { role: true, deletedAt: true } } },
  });
  if (!session || session.expiresAt < new Date() || session.userId !== claims.sub || session.user.deletedAt) return null;
  return { id: session.userId, role: session.user.role, sessionId: session.id };
}

async function authPlugin(app: FastifyInstance) {
  app.decorateRequest("user", undefined);

  app.decorate("authenticate", async (request: FastifyRequest, reply: FastifyReply) => {
    const header = request.headers.authorization;
    // EventSource (used for SSE build/episode progress streams) cannot set custom headers,
    // so those endpoints are also reachable with ?token=... — never accepted for non-GET requests.
    const queryToken = request.method === "GET" ? (request.query as Record<string, string> | undefined)?.token : undefined;
    const bearerToken = header?.startsWith("Bearer ") ? header.slice("Bearer ".length) : queryToken;
    if (!bearerToken || typeof bearerToken !== "string") {
      return reply.code(401).send({ error: "Missing bearer token." });
    }
    let user: AuthenticatedUser | null;
    try {
      user = await resolveUser(bearerToken);
    } catch {
      return reply.code(401).send({ error: "Invalid or expired token." });
    }
    if (!user) return reply.code(401).send({ error: "Session expired or revoked." });
    request.user = user;
  });

  // For public endpoints that do a little more for signed-in callers (e.g. ads measurement
  // matching): sets request.user when a valid bearer token is sent, never rejects.
  app.decorate("identify", async (request: FastifyRequest) => {
    const header = request.headers.authorization;
    if (!header?.startsWith("Bearer ")) return;
    try {
      const user = await resolveUser(header.slice("Bearer ".length));
      if (user) request.user = user;
    } catch {
      // Anonymous then.
    }
  });

  app.decorate("requireAdmin", async (request: FastifyRequest, reply: FastifyReply) => {
    if (request.user?.role !== "ADMIN") {
      return reply.code(403).send({ error: "Admin access required." });
    }
  });
}

export default fp(authPlugin, { name: "auth-plugin" });

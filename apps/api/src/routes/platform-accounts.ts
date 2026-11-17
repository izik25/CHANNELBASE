import crypto from "node:crypto";
import type { FastifyInstance } from "fastify";
import { prisma, type PlatformAccount } from "@channelbase/database";
import { env } from "@channelbase/config";
import { HttpError } from "../plugins/error-handler.js";
import { recordAuditLog } from "../lib/audit.js";
import { kickAutopilot } from "../lib/queue.js";
import { OAUTH_STATE_TTL_SECONDS, oauthCookieAttrs, readCookie, signState, verifyState } from "../lib/oauth-state.js";
import { getOwnedChannelOrThrow } from "../services/channel-service.js";
import {
  applyChannelBranding,
  connectMockYouTubeAccount,
  connectYouTubeAccount,
  isPending,
  isYouTubeConfigured,
  resolvePendingAccount,
  YOUTUBE_CREATE_CHANNEL_URL,
  youtubeAuthorizationUrl,
} from "../services/youtube-channel.js";

const YT_STATE_COOKIE = "cb_yt_state";
const YT_STATE_COOKIE_ATTRS = oauthCookieAttrs("/youtube");

function publicAccount(account: PlatformAccount | null) {
  if (!account) return null;
  const pending = isPending(account);
  const mock = account.externalAccountId.startsWith("mock:");
  return {
    id: account.id,
    status: pending ? ("pending" as const) : ("connected" as const),
    mock,
    channelName: account.channelName,
    externalAccountId: pending ? null : account.externalAccountId,
    url: pending || mock ? null : `https://www.youtube.com/channel/${account.externalAccountId}`,
    studioUrl: pending || mock ? null : `https://studio.youtube.com/channel/${account.externalAccountId}/editing/profile`,
    connectedAt: account.connectedAt,
  };
}

export default async function platformAccountRoutes(app: FastifyInstance) {
  app.get("/platform-accounts", { onRequest: [app.authenticate] }, async (request) => {
    const accounts = await prisma.platformAccount.findMany({
      where: { userId: request.user!.id },
      include: { channel: { select: { id: true, name: true } } },
      orderBy: { connectedAt: "desc" },
    });
    return { accounts: accounts.map((a) => ({ ...publicAccount(a), platform: a.platform, channel: a.channel })) };
  });

  app.delete("/platform-accounts/:id", { onRequest: [app.authenticate] }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const account = await prisma.platformAccount.findUnique({ where: { id } });
    if (!account || account.userId !== request.user!.id) throw new HttpError(404, "Account not found.");
    await prisma.platformAccount.delete({ where: { id } });
    await recordAuditLog({ userId: request.user!.id, action: "platform_account.disconnect", entityType: "PlatformAccount", entityId: id });
    return reply.code(204).send();
  });

  app.get("/channels/:id/youtube", { onRequest: [app.authenticate] }, async (request) => {
    const { id } = request.params as { id: string };
    await getOwnedChannelOrThrow(id, request.user!.id, request.user!.role);
    const account = await prisma.platformAccount.findFirst({ where: { channelId: id, platform: "YOUTUBE" } });
    return { configured: isYouTubeConfigured(), createChannelUrl: YOUTUBE_CREATE_CHANNEL_URL, account: publicAccount(account) };
  });

  /**
   * Browser navigation (not XHR) so the state cookie lands in the same browser that returns from
   * Google — hence the ?token= auth, which the auth plugin accepts on GET.
   */
  app.get("/channels/:id/youtube/connect", { onRequest: [app.authenticate] }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const channel = await getOwnedChannelOrThrow(id, request.user!.id, request.user!.role);
    const back = `${env.APP_URL}/channels/${channel.id}/youtube`;

    if (!isYouTubeConfigured()) {
      const account = await connectMockYouTubeAccount({ userId: request.user!.id, channelId: channel.id, channelName: channel.name });
      await recordAuditLog({ userId: request.user!.id, action: "platform_account.connect", entityType: "PlatformAccount", entityId: account.id, metadata: { mock: true } });
      return reply.redirect(`${back}?connected=1`);
    }

    const nonce = crypto.randomBytes(16).toString("hex");
    const state = signState({ n: nonce, u: request.user!.id, c: channel.id });
    reply.header("Set-Cookie", `${YT_STATE_COOKIE}=${nonce}; ${YT_STATE_COOKIE_ATTRS}; SameSite=Lax; Max-Age=${OAUTH_STATE_TTL_SECONDS}`);
    return reply.redirect(youtubeAuthorizationUrl(state));
  });

  /** Google redirects here (YOUTUBE_REDIRECT_URI) — no bearer token; the signed state + cookie identify the user. */
  app.get("/auth/youtube/callback", async (request, reply) => {
    const { code, state, error } = request.query as { code?: string; state?: string; error?: string };
    reply.header("Set-Cookie", `${YT_STATE_COOKIE}=; ${YT_STATE_COOKIE_ATTRS}; Max-Age=0`);

    const payload = state ? verifyState<{ n: string; u: string; c: string }>(state) : null;
    const back = (query: string) => reply.redirect(`${env.APP_URL}/channels/${payload?.c ?? ""}/youtube?${query}`);
    if (!payload) return reply.redirect(`${env.APP_URL}/dashboard`);
    if (error) return back(`error=${encodeURIComponent("YouTube access was not approved.")}`);
    if (!code || readCookie(request, YT_STATE_COOKIE) !== payload.n) {
      return back(`error=${encodeURIComponent("The connection session expired. Please try again.")}`);
    }

    const channel = await prisma.channel.findUnique({ where: { id: payload.c } });
    if (!channel || channel.deletedAt || channel.userId !== payload.u) return reply.redirect(`${env.APP_URL}/dashboard`);

    try {
      const account = await connectYouTubeAccount({ code, userId: payload.u, channelId: channel.id });
      await recordAuditLog({ userId: payload.u, action: "platform_account.connect", entityType: "PlatformAccount", entityId: account.id, metadata: { pending: isPending(account) } });
      // Somewhere to publish now exists: autopilot can start the first video right away.
      if (!isPending(account)) await kickAutopilot();
      return back(isPending(account) ? "create=1" : "connected=1");
    } catch (err) {
      request.log.error({ err }, "youtube connect failed");
      return back(`error=${encodeURIComponent("Connecting to YouTube failed. Please try again.")}`);
    }
  });

  /**
   * Polled by the YouTube page: links a pending account once the user has created their YouTube
   * channel, and (with ?apply=1, or right after linking) pushes the channel's branding to it.
   */
  app.post("/channels/:id/youtube/sync", { onRequest: [app.authenticate], config: { rateLimit: { max: 30, timeWindow: "1 minute" } } }, async (request) => {
    const { id } = request.params as { id: string };
    await getOwnedChannelOrThrow(id, request.user!.id, request.user!.role);
    const { apply } = (request.body ?? {}) as { apply?: boolean };
    const existing = await prisma.platformAccount.findFirst({ where: { channelId: id, platform: "YOUTUBE" } });
    if (!existing) throw new HttpError(404, "This channel isn't connected to YouTube.");
    if (existing.externalAccountId.startsWith("mock:")) return { account: publicAccount(existing), setup: [] };

    const wasPending = isPending(existing);
    let resolved;
    try {
      resolved = await resolvePendingAccount(existing);
    } catch (err) {
      request.log.error({ err }, "youtube sync failed");
      throw new HttpError(502, "YouTube didn't respond. Please try again, or reconnect.");
    }
    const { account, ytChannel } = resolved;
    const linkedNow = wasPending && !isPending(account);
    if (linkedNow) await kickAutopilot();
    const setup = ytChannel && (apply || linkedNow) ? await applyChannelBranding(account, ytChannel) : [];
    return { account: publicAccount(account), ytTitle: ytChannel?.snippet?.title ?? null, setup };
  });
}

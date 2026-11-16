import { Readable } from "node:stream";
import { google, type youtube_v3 } from "googleapis";
import { prisma, type PlatformAccount } from "@channelbase/database";
import { decryptSecret, encryptSecret, env, getFeatureFlags } from "@channelbase/config";
import { isMadeForKids, type ChannelSpec } from "@channelbase/shared";
import { coverResizePng } from "@channelbase/providers";
import { createLogger } from "@channelbase/logger";
import { providerRouter } from "../lib/providers.js";

const log = createLogger("api:youtube-channel");

/**
 * Connecting a CHANNELBASE channel to YouTube. Google offers no API to create a YouTube channel,
 * so the flow is: the user approves access once; if their Google account has no channel yet we
 * send them to YouTube's own one-click "create channel" page and detect the new channel by
 * polling; then everything the API allows is set up for them (description, keywords, banner,
 * watermark). Title and profile picture are not writable through the API.
 */

// `youtube` covers managing the channel's branding as well as uploads.
const SCOPES = ["https://www.googleapis.com/auth/youtube"];

/** externalAccountId of an account whose Google login has no YouTube channel yet. */
const PENDING_PREFIX = "pending:";

export const YOUTUBE_CREATE_CHANNEL_URL = "https://www.youtube.com/create_channel";

export function isYouTubeConfigured(): boolean {
  return getFeatureFlags().youtubePublishing && Boolean(env.YOUTUBE_CLIENT_ID && env.YOUTUBE_CLIENT_SECRET && env.YOUTUBE_REDIRECT_URI);
}

function oauthClient() {
  return new google.auth.OAuth2(env.YOUTUBE_CLIENT_ID, env.YOUTUBE_CLIENT_SECRET, env.YOUTUBE_REDIRECT_URI);
}

export function youtubeAuthorizationUrl(state: string): string {
  // prompt=consent guarantees a refresh token even when the user approved before.
  return oauthClient().generateAuthUrl({ access_type: "offline", prompt: "consent select_account", scope: SCOPES, state, include_granted_scopes: true });
}

export function isPending(account: Pick<PlatformAccount, "externalAccountId">): boolean {
  return account.externalAccountId.startsWith(PENDING_PREFIX);
}

/** An authorized YouTube client for a stored account; refreshed access tokens are saved back. */
function youtubeFor(account: PlatformAccount): youtube_v3.Youtube {
  const auth = oauthClient();
  auth.setCredentials({
    access_token: decryptSecret(account.encryptedAccessToken),
    refresh_token: account.encryptedRefreshToken ? decryptSecret(account.encryptedRefreshToken) : undefined,
    expiry_date: account.tokenExpiresAt?.getTime(),
  });
  auth.on("tokens", (tokens) => {
    if (!tokens.access_token) return;
    void prisma.platformAccount
      .update({
        where: { id: account.id },
        data: { encryptedAccessToken: encryptSecret(tokens.access_token), tokenExpiresAt: tokens.expiry_date ? new Date(tokens.expiry_date) : undefined },
      })
      .catch((err) => log.warn({ err, accountId: account.id }, "failed to persist refreshed YouTube token"));
  });
  return google.youtube({ version: "v3", auth });
}

async function findOwnChannel(youtube: youtube_v3.Youtube) {
  const { data } = await youtube.channels.list({ part: ["snippet", "brandingSettings"], mine: true });
  return data.items?.[0] ?? null;
}

/**
 * Exchanges the OAuth code and stores the account against the CHANNELBASE channel — linked to
 * its YouTube channel if the Google account has one, otherwise pending until one is created.
 */
export async function connectYouTubeAccount(params: { code: string; userId: string; channelId: string }) {
  const auth = oauthClient();
  const { tokens } = await auth.getToken(params.code);
  if (!tokens.access_token) throw new Error("Google returned no access token.");
  auth.setCredentials(tokens);
  const ytChannel = await findOwnChannel(google.youtube({ version: "v3", auth }));

  const data = {
    userId: params.userId,
    channelId: params.channelId,
    platform: "YOUTUBE" as const,
    externalAccountId: ytChannel?.id ?? `${PENDING_PREFIX}${params.channelId}`,
    channelName: ytChannel?.snippet?.title ?? null,
    encryptedAccessToken: encryptSecret(tokens.access_token),
    encryptedRefreshToken: tokens.refresh_token ? encryptSecret(tokens.refresh_token) : null,
    tokenExpiresAt: tokens.expiry_date ? new Date(tokens.expiry_date) : null,
    connectedAt: new Date(),
  };
  // One YouTube connection per CHANNELBASE channel; reconnecting replaces it.
  return prisma.$transaction(async (tx) => {
    await tx.platformAccount.deleteMany({
      where: { OR: [{ channelId: params.channelId, platform: "YOUTUBE" }, { platform: "YOUTUBE", externalAccountId: data.externalAccountId }] },
    });
    return tx.platformAccount.create({ data });
  });
}

/** Without real credentials the connection is simulated so the rest of the flow stays usable. */
export async function connectMockYouTubeAccount(params: { userId: string; channelId: string; channelName: string }) {
  await prisma.platformAccount.deleteMany({ where: { channelId: params.channelId, platform: "YOUTUBE" } });
  return prisma.platformAccount.create({
    data: {
      userId: params.userId,
      channelId: params.channelId,
      platform: "YOUTUBE",
      externalAccountId: `mock:${params.channelId}`,
      channelName: params.channelName,
      encryptedAccessToken: encryptSecret("mock"),
    },
  });
}

/** For a pending account, checks whether the YouTube channel exists yet and links it if so. */
export async function resolvePendingAccount(account: PlatformAccount): Promise<{ account: PlatformAccount; ytChannel: youtube_v3.Schema$Channel | null }> {
  const youtube = youtubeFor(account);
  const ytChannel = await findOwnChannel(youtube);
  if (!ytChannel?.id || !isPending(account)) return { account, ytChannel };

  const linked = await prisma.$transaction(async (tx) => {
    await tx.platformAccount.deleteMany({ where: { platform: "YOUTUBE", externalAccountId: ytChannel.id!, NOT: { id: account.id } } });
    return tx.platformAccount.update({ where: { id: account.id }, data: { externalAccountId: ytChannel.id!, channelName: ytChannel.snippet?.title ?? null } });
  });
  return { account: linked, ytChannel };
}

export interface SetupStep {
  key: "description" | "keywords" | "banner" | "watermark" | "audience";
  ok: boolean;
  error?: string;
}

function quoteKeyword(k: string): string {
  const clean = k.replace(/["<>]/g, "").trim();
  return /\s/.test(clean) ? `"${clean}"` : clean;
}

function googleErrorMessage(err: unknown): string {
  const e = err as { errors?: { message?: string }[]; message?: string };
  return e.errors?.[0]?.message ?? e.message ?? String(err);
}

/** Pushes everything the API can set onto the linked YouTube channel. Each step fails independently. */
export async function applyChannelBranding(account: PlatformAccount, ytChannel: youtube_v3.Schema$Channel): Promise<SetupStep[]> {
  if (!account.channelId || !ytChannel.id) return [];
  const youtube = youtubeFor(account);
  const [channel, specRow, banner, logo] = await Promise.all([
    prisma.channel.findUniqueOrThrow({ where: { id: account.channelId } }),
    prisma.channelSpecVersion.findFirst({ where: { channelId: account.channelId }, orderBy: { version: "desc" } }),
    prisma.asset.findFirst({ where: { channelId: account.channelId, type: "BANNER", status: "READY" }, orderBy: { createdAt: "desc" } }),
    prisma.asset.findFirst({ where: { channelId: account.channelId, type: "LOGO", status: "READY" }, orderBy: { createdAt: "desc" } }),
  ]);
  const spec = specRow?.spec as ChannelSpec | undefined;
  const steps: SetupStep[] = [];

  let bannerExternalUrl: string | undefined;
  if (banner?.storageKey) {
    try {
      // YouTube wants 16:9 and at least 2048x1152; generated banners may come in other shapes.
      const png = await coverResizePng(await providerRouter.storage.get(banner.storageKey), 2560, 1440);
      const { data } = await youtube.channelBanners.insert({ media: { mimeType: "image/png", body: Readable.from(png) } });
      bannerExternalUrl = data.url ?? undefined;
    } catch (err) {
      steps.push({ key: "banner", ok: false, error: googleErrorMessage(err) });
    }
  }

  const description = [channel.tagline, spec?.positioning.valueProposition, spec?.publishingStrategy?.publishingCadenceDescription]
    .filter(Boolean)
    .join("\n\n")
    .replace(/[<>]/g, "")
    .slice(0, 1000);
  const keywordList = [spec?.identity.niche, spec?.identity.subNiche, ...(spec?.contentStrategy.contentPillars ?? [])].filter((k): k is string => !!k);
  let keywords = "";
  for (const k of keywordList.map(quoteKeyword)) if ((keywords + " " + k).trim().length <= 480) keywords = (keywords + " " + k).trim();

  try {
    // brandingSettings is replaced wholesale on update, so start from what's there.
    const current = ytChannel.brandingSettings ?? {};
    await youtube.channels.update({
      part: ["brandingSettings"],
      requestBody: {
        id: ytChannel.id,
        brandingSettings: {
          ...current,
          channel: { ...current.channel, description, ...(keywords ? { keywords } : {}) },
          ...(bannerExternalUrl ? { image: { ...current.image, bannerExternalUrl } } : {}),
        },
      },
    });
    steps.push({ key: "description", ok: true }, { key: "keywords", ok: true });
    if (bannerExternalUrl) steps.push({ key: "banner", ok: true });
  } catch (err) {
    const error = googleErrorMessage(err);
    steps.push({ key: "description", ok: false, error }, { key: "keywords", ok: false, error });
    if (bannerExternalUrl) steps.push({ key: "banner", ok: false, error });
  }

  if (logo?.storageKey) {
    try {
      const png = await coverResizePng(await providerRouter.storage.get(logo.storageKey), 150, 150);
      await youtube.watermarks.set({
        channelId: ytChannel.id,
        requestBody: { position: { type: "corner", cornerPosition: "topRight" }, timing: { type: "offsetFromEnd", offsetMs: "15000", durationMs: "15000" } },
        media: { mimeType: "image/png", body: Readable.from(png) },
      });
      steps.push({ key: "watermark", ok: true });
    } catch (err) {
      steps.push({ key: "watermark", ok: false, error: googleErrorMessage(err) });
    }
  }

  if (spec) {
    try {
      // Channel-level COPPA setting; each upload also declares it per video.
      await youtube.channels.update({ part: ["status"], requestBody: { id: ytChannel.id, status: { selfDeclaredMadeForKids: isMadeForKids(spec) } } });
      steps.push({ key: "audience", ok: true });
    } catch (err) {
      steps.push({ key: "audience", ok: false, error: googleErrorMessage(err) });
    }
  }

  log.info({ channelId: account.channelId, ytChannelId: ytChannel.id, steps }, "applied YouTube branding");
  return steps;
}

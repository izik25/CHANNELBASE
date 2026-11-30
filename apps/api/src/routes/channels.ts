import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { prisma, Prisma } from "@channelbase/database";
import { env } from "@channelbase/config";
import type { ChannelBuildProgressEvent } from "@channelbase/shared";
import { briefAnswerSchema, briefSlotsSchema, CHANNEL_BUILD_STAGE_LABELS, channelBriefSchema, MAX_BRIEF_ANSWERS } from "@channelbase/shared";
import { continueInterview, INTERVIEW_LOCALES, startInterview } from "../services/channel-interview.js";
import { HttpError } from "../plugins/error-handler.js";
import { getOwnedChannelOrThrow, deriveWorkingTitle } from "../services/channel-service.js";
import { generateLogoDraft, logoDraftsLeft, saveUploadedLogo, suggestChannelNames } from "../services/channel-onboarding.js";
import { createAndEnqueueJobRun } from "../services/job-service.js";
import { subscribeToBuildProgress } from "../lib/pubsub.js";
import { kickAutopilot } from "../lib/queue.js";
import { recordAuditLog } from "../lib/audit.js";
import { assertCanBuildChannel } from "../services/channel-limits.js";
import { assertSpendAllowed } from "../services/spend-guard.js";
import { channelBuildEta } from "../services/production-eta.js";
import { UsageRecorder, getAutopilotStatus } from "@channelbase/ai";
import { withLLMUsage, type LLMUsage } from "@channelbase/providers";

const promptSchema = z.string().trim().min(10, "Describe your channel in a bit more detail.").max(2000);
const channelNameSchema = z.string().trim().min(2, "Give your channel a name.").max(40, "Keep the name under 40 characters.");
const taglineSchema = z.string().trim().max(90).nullable().optional();

/** The interview's answers; null clears them (e.g. the creator skipped the questions after a new idea). */
const briefBodySchema = channelBriefSchema.nullable().optional();

const createChannelSchema = z.object({
  prompt: promptSchema,
  name: channelNameSchema.optional(),
  tagline: taglineSchema,
  brief: briefBodySchema,
});

const nameSuggestionsBodySchema = z.object({
  prompt: promptSchema,
  exclude: z.array(z.string().max(60)).max(30).default([]),
});

const interviewLocaleSchema = z.enum(INTERVIEW_LOCALES).catch("en");

const interviewStartSchema = z.object({
  prompt: promptSchema,
  locale: interviewLocaleSchema,
});

const interviewNextSchema = z.object({
  prompt: promptSchema,
  locale: interviewLocaleSchema,
  slots: briefSlotsSchema.default({}),
  answers: z.array(briefAnswerSchema).max(MAX_BRIEF_ANSWERS).default([]),
  followUpsAsked: z.number().int().min(0).max(10).default(0),
});

const updateChannelSchema = z.object({
  prompt: promptSchema.optional(),
  name: channelNameSchema.optional(),
  tagline: taglineSchema,
  brief: briefBodySchema,
});

const settingsSchema = z.object({
  language: z.string().trim().min(2).max(35).optional(),
  countryTarget: z.string().trim().max(64).optional(),
  approvalMode: z.enum(["MANUAL", "AUTOPILOT"]).optional(),
});

const createEpisodeSchema = z.object({
  title: z.string().trim().min(1).max(200),
  format: z.enum(["LONG_VIDEO", "SHORT", "TRAILER", "TEASER", "COMMUNITY_POST"]).default("LONG_VIDEO"),
  targetDurationSeconds: z.number().int().positive().max(60),
  seriesId: z.string().max(64).optional(),
});

const usageRecorder = new UsageRecorder();

export default async function channelRoutes(app: FastifyInstance) {
  app.addHook("onRequest", app.authenticate);

  app.get("/channels", async (request) => {
    const channels = await prisma.channel.findMany({
      where: { userId: request.user!.id, deletedAt: null },
      orderBy: { createdAt: "desc" },
    });
    const avatarIds = channels.map((c) => c.avatarAssetId).filter((id): id is string => !!id);
    const avatars = await prisma.asset.findMany({ where: { id: { in: avatarIds } }, select: { id: true, url: true } });
    const avatarUrlById = new Map(avatars.map((a) => [a.id, a.url]));
    return { channels: channels.map((c) => ({ ...c, avatarUrl: (c.avatarAssetId && avatarUrlById.get(c.avatarAssetId)) || null })) };
  });

  /** Name ideas for the new-channel wizard; nothing is saved until the user picks one. */
  app.post("/channels/name-suggestions", { config: { rateLimit: { max: 20, timeWindow: "1 minute" } } }, async (request) => {
    const { prompt, exclude } = nameSuggestionsBodySchema.parse(request.body);
    const userId = request.user!.id;
    const suggestions = await withLLMUsage(
      () => suggestChannelNames(prompt, exclude),
      async (usage) => {
        for (const u of usage) {
          await usageRecorder.record({ userId, provider: u.provider, providerModel: u.model, operation: "llm:name-suggestions", inputTokens: u.inputTokens, outputTokens: u.outputTokens });
        }
      },
    );
    return { suggestions };
  });

  /** Records the interview's model calls against the account, like the name ideas. */
  const recordInterviewUsage = (userId: string) => async (usage: LLMUsage[]) => {
    for (const u of usage) {
      await usageRecorder.record({ userId, provider: u.provider, providerModel: u.model, operation: "llm:channel-interview", inputTokens: u.inputTokens, outputTokens: u.outputTokens });
    }
  };

  /**
   * The new-channel interview (see services/channel-interview.ts). Nothing is saved: the web app
   * keeps the conversation and sends the final brief with the channel.
   */
  app.post("/channels/interview/start", { config: { rateLimit: { max: 20, timeWindow: "1 minute" } } }, async (request) => {
    const { prompt, locale } = interviewStartSchema.parse(request.body);
    return withLLMUsage(() => startInterview(prompt, locale), recordInterviewUsage(request.user!.id));
  });

  app.post("/channels/interview/next", { config: { rateLimit: { max: 20, timeWindow: "1 minute" } } }, async (request) => {
    const body = interviewNextSchema.parse(request.body);
    return withLLMUsage(() => continueInterview(body), recordInterviewUsage(request.user!.id));
  });

  app.post("/channels", { config: { rateLimit: { max: 20, timeWindow: "1 hour" } } }, async (request, reply) => {
    const { prompt, name, tagline, brief } = createChannelSchema.parse(request.body);
    const channel = await prisma.channel.create({
      data: {
        userId: request.user!.id,
        name: name ?? deriveWorkingTitle(prompt),
        tagline: tagline ?? null,
        draftPrompt: prompt,
        brief: brief ?? undefined,
        status: "DRAFT",
        // The channel runs itself from day one; the creator can switch to manual in Settings.
        approvalMode: "AUTOPILOT",
      },
    });
    await recordAuditLog({ userId: request.user!.id, action: "channel.create", entityType: "Channel", entityId: channel.id });
    return reply.code(201).send({ channel });
  });

  app.patch("/channels/:id", async (request, reply) => {
    const { id } = request.params as { id: string };
    const channel = await getOwnedChannelOrThrow(id, request.user!.id, request.user!.role);
    const body = updateChannelSchema.parse(request.body);
    if ((body.prompt || body.brief !== undefined) && channel.status !== "DRAFT") throw new HttpError(409, "The idea can only be changed before the channel is built.");
    const brief = body.brief === undefined ? undefined : body.brief === null ? Prisma.DbNull : body.brief;
    const updated = await prisma.channel.update({ where: { id: channel.id }, data: { draftPrompt: body.prompt, name: body.name, tagline: body.tagline, brief } });
    return reply.send({ channel: updated });
  });

  app.get("/channels/:id/logo", async (request) => {
    const { id } = request.params as { id: string };
    await getOwnedChannelOrThrow(id, request.user!.id, request.user!.role);
    const [logo, draftsLeft] = await Promise.all([
      prisma.asset.findFirst({ where: { channelId: id, type: "LOGO", status: "READY" }, orderBy: { createdAt: "desc" } }),
      logoDraftsLeft(id),
    ]);
    return { logo, draftsLeft };
  });

  app.post("/channels/:id/logo/generate", { preHandler: [app.requireVerifiedEmail], config: { rateLimit: { max: 6, timeWindow: "1 minute" } } }, async (request) => {
    const { id } = request.params as { id: string };
    const channel = await getOwnedChannelOrThrow(id, request.user!.id, request.user!.role);
    await assertSpendAllowed(request.user!);
    return generateLogoDraft(channel);
  });

  // The only route that takes a file: a 5 MB image is ~6.7 MB as a base64 data URL.
  app.post("/channels/:id/logo", { bodyLimit: 8 * 1024 * 1024, config: { rateLimit: { max: 10, timeWindow: "1 minute" } } }, async (request) => {
    const { id } = request.params as { id: string };
    await getOwnedChannelOrThrow(id, request.user!.id, request.user!.role);
    const { dataUrl } = z.object({ dataUrl: z.string().min(1).max(8 * 1024 * 1024) }).parse(request.body);
    return { logo: await saveUploadedLogo(id, dataUrl) };
  });

  app.get("/channels/:id", async (request) => {
    const { id } = request.params as { id: string };
    const channel = await getOwnedChannelOrThrow(id, request.user!.id, request.user!.role);
    const [latestSpec, characterCount, episodeCount, avatar] = await Promise.all([
      prisma.channelSpecVersion.findFirst({ where: { channelId: id }, orderBy: { version: "desc" } }),
      prisma.character.count({ where: { channelId: id, deletedAt: null } }),
      prisma.episode.count({ where: { channelId: id, deletedAt: null } }),
      channel.avatarAssetId ? prisma.asset.findUnique({ where: { id: channel.avatarAssetId }, select: { url: true } }) : null,
    ]);
    return { channel: { ...channel, avatarUrl: avatar?.url ?? null }, latestSpec, characterCount, episodeCount };
  });

  app.delete("/channels/:id", async (request, reply) => {
    const { id } = request.params as { id: string };
    const channel = await getOwnedChannelOrThrow(id, request.user!.id, request.user!.role);
    await prisma.channel.update({ where: { id: channel.id }, data: { deletedAt: new Date(), status: "ARCHIVED" } });
    await recordAuditLog({ userId: request.user!.id, action: "channel.delete", entityType: "Channel", entityId: channel.id });
    return reply.code(204).send();
  });

  app.post("/channels/:id/build", { preHandler: [app.requireVerifiedEmail] }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const channel = await getOwnedChannelOrThrow(id, request.user!.id, request.user!.role);
    if (!channel.draftPrompt) throw new HttpError(400, "This channel has no pending prompt to build from.");
    if (channel.status === "ACTIVE") throw new HttpError(409, "This channel is already built.");
    await assertSpendAllowed(request.user!);
    await assertCanBuildChannel(request.user!, channel.id, request.ip);
    if (channel.status === "BUILDING") {
      // A channel left in BUILDING by a failed run (or a crash before it was queued) may be retried.
      const latest = await prisma.jobRun.findFirst({ where: { channelId: channel.id, jobType: "CREATE_CHANNEL" }, orderBy: { createdAt: "desc" } });
      if (latest && latest.status !== "FAILED") throw new HttpError(409, "This channel is already building.");
    }

    await prisma.channel.update({ where: { id: channel.id }, data: { status: "BUILDING" } });
    try {
      const jobRun = await createAndEnqueueJobRun({
        jobType: "CREATE_CHANNEL",
        entityId: channel.id,
        channelId: channel.id,
        // A name still equal to the working title was never chosen by the user, so the build may
        // replace it with the Channel Brain's pick.
        payload: { channelId: channel.id, prompt: channel.draftPrompt, keepName: channel.name !== deriveWorkingTitle(channel.draftPrompt) },
        idempotencyKey: `create-channel:${channel.id}`,
      });
      return reply.code(202).send({ jobRunId: jobRun.id });
    } catch (err) {
      await prisma.channel.update({ where: { id: channel.id }, data: { status: "DRAFT" } });
      throw err;
    }
  });

  /**
   * Server-Sent Events stream of build progress. The web app never sees
   * provider names or job internals here — only the 7 named stages from
   * @channelbase/shared's CHANNEL_BUILD_STAGES.
   */
  app.get("/channels/:id/build-status", async (request, reply) => {
    const { id } = request.params as { id: string };
    const channel = await getOwnedChannelOrThrow(id, request.user!.id, request.user!.role);

    reply.raw.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
      // This route writes the response via reply.raw directly (required to stream SSE
      // chunks as they're produced), which bypasses Fastify's normal reply pipeline —
      // and with it, the CORS headers @fastify/cors would otherwise attach via
      // reply.header(). Without this, the browser (unlike curl, which ignores CORS
      // entirely) silently discards the whole response and EventSource never fires
      // onmessage, which looks exactly like "stuck with no error and no data."
      "Access-Control-Allow-Origin": env.APP_URL,
      "Access-Control-Allow-Credentials": "true",
    });

    let closed = false;
    let heartbeat: ReturnType<typeof setInterval> | undefined;
    let poll: ReturnType<typeof setInterval> | undefined;
    let unsubscribe: (() => void) | undefined;
    // In-progress events also carry when the build began and when it should be done
    // (services/production-eta.ts), for the ticking clock on the build screen.
    let eta = await channelBuildEta(channel.id).catch(() => null);
    const send = (event: ChannelBuildProgressEvent) => {
      if (closed) return;
      const payload = event.status === "IN_PROGRESS" && eta ? { ...event, ...eta } : event;
      reply.raw.write(`data: ${JSON.stringify(payload)}\n\n`);
    };
    const finish = () => {
      if (closed) return;
      closed = true;
      if (heartbeat) clearInterval(heartbeat);
      if (poll) clearInterval(poll);
      if (unsubscribe) unsubscribe();
      reply.raw.end();
    };

    request.raw.on("close", finish);

    // Redis pub/sub has no message replay, and mock providers can finish a whole channel
    // build in well under a second — so the subscription MUST be live before we ever check
    // "is it already done?", or a fast build's progress events vanish into a gap between
    // the check and the subscribe call, leaving the client stuck at its initial state
    // forever. subscribeToBuildProgress's promise only resolves once Redis has acknowledged
    // the SUBSCRIBE, closing that gap; the poll below is a second, belt-and-suspenders
    // safety net in case of any other missed message.
    unsubscribe = await subscribeToBuildProgress(channel.id, (event) => {
      send(event);
      if ((event.status === "COMPLETED" && event.stage === "CHANNEL_READY") || event.status === "FAILED") finish();
    });
    if (closed) {
      // The stream was already closed (client disconnected) while we were awaiting the
      // subscribe call — tear down the connection we just opened instead of leaking it.
      unsubscribe();
      return;
    }

    let lastSentProgress = -1;
    // Polls JobRun as a fallback to pub/sub, both for the terminal state (see the big
    // comment above) AND for in-progress snapshots: mock providers can blow through every
    // stage between two 1.5s polls, so most of the time this still only shows a couple of
    // stages before COMPLETED — that's expected and fine (a real provider taking real time
    // per stage would show the full animation); what matters is the stream always reaches
    // a terminal state instead of hanging on the client's initial optimistic guess.
    const checkState = async () => {
      if (closed) return;
      const latestJobRun = await prisma.jobRun.findFirst({
        where: { channelId: channel.id, jobType: "CREATE_CHANNEL" },
        orderBy: { createdAt: "desc" },
      });
      if (!latestJobRun) return;
      if (!eta) eta = await channelBuildEta(channel.id).catch(() => null);

      if (latestJobRun.status === "COMPLETED") {
        send({
          channelId: channel.id,
          stage: "CHANNEL_READY",
          label: CHANNEL_BUILD_STAGE_LABELS.CHANNEL_READY,
          progress: 100,
          status: "COMPLETED",
          timestamp: new Date().toISOString(),
        });
        finish();
      } else if (latestJobRun.status === "FAILED") {
        send({
          channelId: channel.id,
          stage: "UNDERSTANDING_CONCEPT",
          label: "Channel build failed",
          progress: latestJobRun.progress,
          status: "FAILED",
          // The raw error (often a database message) stays in the JobRun for us, not the creator.
          error: "We couldn't finish building your channel. Please try again.",
          timestamp: new Date().toISOString(),
        });
        finish();
      } else if (latestJobRun.progress > lastSentProgress) {
        lastSentProgress = latestJobRun.progress;
        const stage = (latestJobRun.stage as keyof typeof CHANNEL_BUILD_STAGE_LABELS | null) ?? "UNDERSTANDING_CONCEPT";
        send({
          channelId: channel.id,
          stage,
          label: CHANNEL_BUILD_STAGE_LABELS[stage] ?? "Building your channel",
          progress: latestJobRun.progress,
          status: "IN_PROGRESS",
          timestamp: new Date().toISOString(),
        });
      }
    };

    heartbeat = setInterval(() => reply.raw.write(": heartbeat\n\n"), 15000);
    poll = setInterval(checkState, 1500);
    await checkState();
  });

  app.get("/channels/:id/brand", async (request) => {
    const { id } = request.params as { id: string };
    await getOwnedChannelOrThrow(id, request.user!.id, request.user!.role);
    const brand = await prisma.brandBible.findFirst({ where: { channelId: id }, orderBy: { version: "desc" } });
    return { brand };
  });

  app.get("/channels/:id/worlds", async (request) => {
    const { id } = request.params as { id: string };
    await getOwnedChannelOrThrow(id, request.user!.id, request.user!.role);
    const worlds = await prisma.world.findMany({ where: { channelId: id }, include: { locations: true } });
    return { worlds };
  });

  app.get("/channels/:id/characters", async (request) => {
    const { id } = request.params as { id: string };
    await getOwnedChannelOrThrow(id, request.user!.id, request.user!.role);
    const characters = await prisma.character.findMany({
      where: { channelId: id, deletedAt: null },
      include: { references: { include: { asset: true } } },
      orderBy: { createdAt: "asc" },
    });
    return { characters };
  });

  app.get("/channels/:id/calendar", async (request) => {
    const { id } = request.params as { id: string };
    await getOwnedChannelOrThrow(id, request.user!.id, request.user!.role);
    const plans = await prisma.contentPlan.findMany({
      where: { channelId: id },
      include: { items: { include: { episode: true }, orderBy: { targetPublishDate: "asc" } } },
      orderBy: { periodStart: "desc" },
    });
    return { plans };
  });

  app.get("/channels/:id/content", async (request) => {
    const { id } = request.params as { id: string };
    await getOwnedChannelOrThrow(id, request.user!.id, request.user!.role);
    const episodes = await prisma.episode.findMany({
      where: { channelId: id, deletedAt: null },
      include: { series: true, assets: { where: { type: "THUMBNAIL" }, take: 1 } },
      orderBy: { updatedAt: "desc" },
    });
    return { episodes };
  });

  app.post("/channels/:id/episodes", { preHandler: [app.requireVerifiedEmail] }, async (request, reply) => {
    const { id } = request.params as { id: string };
    await getOwnedChannelOrThrow(id, request.user!.id, request.user!.role);
    const body = createEpisodeSchema.parse(request.body);
    // A series from another channel would be linked and then returned with this channel's content.
    if (body.seriesId && !(await prisma.series.findFirst({ where: { id: body.seriesId, channelId: id }, select: { id: true } }))) {
      throw new HttpError(404, "Series not found on this channel.");
    }
    const episode = await prisma.episode.create({
      data: {
        channelId: id,
        title: body.title,
        format: body.format,
        targetDurationSeconds: body.targetDurationSeconds,
        seriesId: body.seriesId,
        status: "IDEA",
      },
    });
    return reply.code(201).send({ episode });
  });

  app.patch("/channels/:id/settings", async (request, reply) => {
    const { id } = request.params as { id: string };
    const channel = await getOwnedChannelOrThrow(id, request.user!.id, request.user!.role);
    const body = settingsSchema.parse(request.body);

    const updated = await prisma.channel.update({
      where: { id: channel.id },
      data: {
        language: body.language,
        countryTarget: body.countryTarget,
        approvalMode: body.approvalMode,
      },
    });
    if (body.approvalMode && body.approvalMode !== channel.approvalMode) {
      await recordAuditLog({ userId: request.user!.id, action: `channel.approval_mode.${body.approvalMode.toLowerCase()}`, entityType: "Channel", entityId: channel.id });
      if (body.approvalMode === "AUTOPILOT") await kickAutopilot();
    }
    return reply.send({ channel: updated });
  });

  /** What autopilot is doing for this channel: next video, what's in production, and anything waiting for the creator. */
  app.get("/channels/:id/autopilot", async (request) => {
    const { id } = request.params as { id: string };
    await getOwnedChannelOrThrow(id, request.user!.id, request.user!.role);
    return { autopilot: await getAutopilotStatus(id) };
  });
}

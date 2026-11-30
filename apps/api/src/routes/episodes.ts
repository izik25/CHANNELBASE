import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { Prisma, prisma } from "@channelbase/database";
import { env } from "@channelbase/config";
import { CostCalculator } from "@channelbase/ai";
import { EPISODE_PIPELINE_ORDER } from "@channelbase/shared";
import { HttpError } from "../plugins/error-handler.js";
import { createAndEnqueueJobRun } from "../services/job-service.js";
import { claimVideoForEpisode, getVideoQuota } from "../services/subscription-service.js";
import { assertSpendAllowed } from "../services/spend-guard.js";
import { subscribeToEpisodeProgress, type EpisodeProgressEvent } from "../lib/pubsub.js";
import { episodeEta } from "../services/production-eta.js";

async function getOwnedEpisodeOrThrow(episodeId: string, userId: string, role: "USER" | "ADMIN") {
  const episode = await prisma.episode.findUnique({ where: { id: episodeId }, include: { channel: true } });
  if (!episode || episode.deletedAt) throw new HttpError(404, "Episode not found.");
  if (episode.channel.userId !== userId && role !== "ADMIN") throw new HttpError(403, "You do not have access to this episode.");
  return episode;
}

const reviewSchema = z.object({ decision: z.enum(["APPROVED", "REJECTED", "REGENERATE"]) });

const publishSchema = z.object({
  platformAccountId: z.string().min(1).max(64).optional(),
  publishAt: z.string().datetime({ offset: true }).optional(),
});

/** PLANNED is startable only when no job is actually queued for it (a start that never got going). */
const STARTABLE_STATUSES = ["IDEA", "PLANNED", "FAILED"] as const;

async function hasActiveJob(episodeId: string) {
  return (await prisma.jobRun.count({ where: { episodeId, status: { in: ["PENDING", "RUNNING", "RETRYING"] } } })) > 0;
}

export default async function episodeRoutes(app: FastifyInstance) {
  app.addHook("onRequest", app.authenticate);

  app.get("/episodes/:id", async (request) => {
    const { id } = request.params as { id: string };
    const episode = await getOwnedEpisodeOrThrow(id, request.user!.id, request.user!.role);
    const [scenes, assets, qualityReviews, cost, publishedContent] = await Promise.all([
      prisma.scene.findMany({ where: { episodeId: id }, include: { shots: true, characters: { include: { character: true } }, location: true }, orderBy: { sceneNumber: "asc" } }),
      prisma.asset.findMany({ where: { episodeId: id }, orderBy: { createdAt: "desc" } }),
      prisma.qualityReview.findMany({ where: { episodeId: id }, orderBy: { createdAt: "desc" }, take: 1 }),
      new CostCalculator().getEpisodeCost(id),
      prisma.publishedContent.findFirst({ where: { episodeId: id }, orderBy: { createdAt: "desc" } }),
    ]);
    return { episode, scenes, assets, qualityReview: qualityReviews[0] ?? null, cost, publishedContent };
  });

  app.post("/episodes/:id/publish", async (request, reply) => {
    const { id } = request.params as { id: string };
    const episode = await getOwnedEpisodeOrThrow(id, request.user!.id, request.user!.role);
    if (episode.status !== "READY") {
      throw new HttpError(409, `Episode must be READY to publish (current status: ${episode.status}).`);
    }

    const body = publishSchema.parse(request.body ?? {});
    // Default to the YouTube channel connected to this episode's channel; a "pending:" account is
    // still waiting for its YouTube channel to be created and can't receive uploads.
    const platformAccount = body.platformAccountId
      ? await prisma.platformAccount.findUnique({ where: { id: body.platformAccountId } })
      : await prisma.platformAccount.findFirst({
          where: { channelId: episode.channelId, platform: "YOUTUBE", NOT: { externalAccountId: { startsWith: "pending:" } } },
          orderBy: { connectedAt: "desc" },
        });

    if (!platformAccount || platformAccount.userId !== request.user!.id || platformAccount.externalAccountId.startsWith("pending:")) {
      throw new HttpError(400, "Connect this channel to YouTube (the YouTube tab) before publishing.");
    }

    // Conditional, so a double click (or autopilot publishing it at that moment) can't upload twice.
    const taken = await prisma.episode.updateMany({ where: { id, status: "READY" }, data: { status: "SCHEDULED" } });
    if (taken.count === 0) throw new HttpError(409, "This episode is already being published.");
    const jobRun = await createAndEnqueueJobRun({
      jobType: "PUBLISH_VIDEO",
      entityId: episode.id,
      channelId: episode.channelId,
      episodeId: episode.id,
      payload: { episodeId: episode.id, platformAccountId: platformAccount.id, publishAt: body.publishAt },
      idempotencyKey: `publish-episode:${episode.id}:${Date.now()}`,
      // Unlike generation jobs, publishing should never silently auto-retry: retrying a
      // failed upload to a real platform without the user knowing risks double-publishing.
      // Fail fast, revert to READY (see processors/publish-video.ts), and let the user
      // explicitly click Publish again.
      maxAttempts: 1,
    });

    return reply.code(202).send({ jobRunId: jobRun.id });
  });

  app.post("/episodes/:id/generate", { preHandler: [app.requireVerifiedEmail] }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const episode = await getOwnedEpisodeOrThrow(id, request.user!.id, request.user!.role);
    const inProgress = `Episode is already in progress or complete (status: ${episode.status}).`;
    if (!(STARTABLE_STATUSES as readonly string[]).includes(episode.status) || (episode.status === "PLANNED" && (await hasActiveJob(id)))) {
      throw new HttpError(409, inProgress);
    }
    // A retry of an already-counted video costs provider money too, so the cap applies to both.
    await assertSpendAllowed(request.user!);
    if (request.user!.role !== "ADMIN") await claimVideoForEpisode(episode);

    // Retrying a failed episode that already has its script and scenes resumes from the
    // visuals stage; stages reuse every asset that's already READY, so only what failed
    // is generated (and paid for) again. A fresh episode starts with the script.
    const resume = episode.status === "FAILED" && (await prisma.scene.count({ where: { episodeId: id, directorSpec: { not: Prisma.DbNull } } })) > 0;
    // Conditional on the status we checked, so a double click (or autopilot starting the same
    // episode at that moment) can't queue the production twice.
    const taken = await prisma.episode.updateMany({ where: { id, status: episode.status }, data: { status: resume ? "ASSET_GENERATION" : "PLANNED", lastError: null } });
    if (taken.count === 0) throw new HttpError(409, inProgress);
    const jobRun = await createAndEnqueueJobRun({
      jobType: resume ? "GENERATE_IMAGE" : "GENERATE_SCRIPT",
      entityId: episode.id,
      channelId: episode.channelId,
      episodeId: episode.id,
      payload: { episodeId: episode.id },
      idempotencyKey: `generate-episode:${episode.id}:${Date.now()}`,
    });

    // Lets the web app say how many videos are left after this one.
    return reply.code(202).send({ jobRunId: jobRun.id, videoQuota: await getVideoQuota(episode.channel.userId) });
  });

  // Every regeneration is a paid provider call.
  app.post("/episodes/:id/assets/:assetId/regenerate", { preHandler: [app.requireVerifiedEmail], config: { rateLimit: { max: 10, timeWindow: "1 minute" } } }, async (request, reply) => {
    const { id, assetId } = request.params as { id: string; assetId: string };
    await getOwnedEpisodeOrThrow(id, request.user!.id, request.user!.role);
    const asset = await prisma.asset.findUnique({ where: { id: assetId } });
    if (!asset || asset.episodeId !== id) throw new HttpError(404, "Asset not found on this episode.");
    if (asset.status === "QUEUED" || asset.status === "GENERATING") throw new HttpError(409, "This asset is already being generated.");
    await assertSpendAllowed(request.user!);

    await prisma.asset.update({ where: { id: assetId }, data: { status: "QUEUED", error: null, reviewDecision: null } });
    const jobTypeByAssetType: Record<string, "GENERATE_IMAGE" | "GENERATE_VIDEO" | "GENERATE_VOICE" | "GENERATE_MUSIC" | "GENERATE_THUMBNAIL"> = {
      IMAGE: "GENERATE_IMAGE",
      VIDEO: "GENERATE_VIDEO",
      VOICE: "GENERATE_VOICE",
      MUSIC: "GENERATE_MUSIC",
      THUMBNAIL: "GENERATE_THUMBNAIL",
    };
    const jobType = jobTypeByAssetType[asset.type] ?? "GENERATE_IMAGE";
    const jobRun = await createAndEnqueueJobRun({
      jobType,
      entityId: asset.id,
      channelId: asset.channelId,
      episodeId: id,
      payload: { assetId: asset.id, episodeId: id, regenerate: true },
    });
    return reply.code(202).send({ jobRunId: jobRun.id });
  });

  app.post("/episodes/:id/scenes/:sceneId/review", async (request, reply) => {
    const { id, sceneId } = request.params as { id: string; sceneId: string };
    await getOwnedEpisodeOrThrow(id, request.user!.id, request.user!.role);
    const { decision } = reviewSchema.parse(request.body);
    // Scoped to this episode: owning one episode must not allow editing another account's scenes.
    const updated = await prisma.scene.updateMany({ where: { id: sceneId, episodeId: id }, data: { reviewDecision: decision } });
    if (updated.count === 0) throw new HttpError(404, "Scene not found on this episode.");
    return reply.send({ scene: await prisma.scene.findUnique({ where: { id: sceneId } }) });
  });

  app.get("/episodes/:id/progress", async (request, reply) => {
    const { id } = request.params as { id: string };
    const episode = await getOwnedEpisodeOrThrow(id, request.user!.id, request.user!.role);

    // See routes/channels.ts's build-status handler for why the CORS headers below are
    // required here even though @fastify/cors is registered globally.
    reply.raw.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
      "Access-Control-Allow-Origin": env.APP_URL,
      "Access-Control-Allow-Credentials": "true",
    });

    let closed = false;
    let heartbeat: ReturnType<typeof setInterval> | undefined;
    let poll: ReturnType<typeof setInterval> | undefined;
    let unsubscribe: (() => void) | undefined;
    const TERMINAL = new Set(["READY", "PUBLISHED", "FAILED"]);
    const send = (event: EpisodeProgressEvent) => {
      if (closed) return;
      reply.raw.write(`data: ${JSON.stringify(event)}\n\n`);
    };
    // While it runs, every event also carries when this run began and when it should be done,
    // so the page can show a ticking clock and the creator can see it isn't stuck.
    const sendLive = async (event: EpisodeProgressEvent) => {
      const eta = TERMINAL.has(event.status) ? null : await episodeEta(episode.id).catch(() => null);
      send(eta ? { ...event, ...eta } : event);
    };
    const pipelineProgress = (status: (typeof EPISODE_PIPELINE_ORDER)[number]) => {
      const stageIndex = EPISODE_PIPELINE_ORDER.indexOf(status);
      return stageIndex >= 0 ? Math.round((stageIndex / (EPISODE_PIPELINE_ORDER.length - 1)) * 100) : 0;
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
    await sendLive({ episodeId: episode.id, status: episode.status, progress: pipelineProgress(episode.status), timestamp: new Date().toISOString() });
    if (TERMINAL.has(episode.status)) {
      finish();
      return;
    }

    // See routes/channels.ts's build-status handler for why the subscribe MUST be awaited
    // before any "is it already done?" check — mock providers can finish a whole episode
    // faster than an SSE handshake, and Redis pub/sub never replays missed messages.
    unsubscribe = await subscribeToEpisodeProgress(episode.id, (event) => {
      if (TERMINAL.has(event.status)) {
        send(event);
        finish();
      } else void sendLive(event);
    });
    if (closed) {
      unsubscribe();
      return;
    }

    let lastSentStatus = episode.status;
    const checkState = async () => {
      if (closed) return;
      const current = await prisma.episode.findUnique({ where: { id: episode.id }, select: { status: true } });
      if (!current) return;

      if (TERMINAL.has(current.status)) {
        send({ episodeId: episode.id, status: current.status, progress: 100, timestamp: new Date().toISOString() });
        finish();
      } else if (current.status !== lastSentStatus) {
        lastSentStatus = current.status;
        await sendLive({ episodeId: episode.id, status: current.status, progress: pipelineProgress(current.status), timestamp: new Date().toISOString() });
      }
    };

    heartbeat = setInterval(() => reply.raw.write(": heartbeat\n\n"), 15000);
    poll = setInterval(checkState, 1500);
    await checkState();
  });
}

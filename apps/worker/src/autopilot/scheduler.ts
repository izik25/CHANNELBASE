import { Prisma, prisma } from "@channelbase/database";
import {
  AUTOPILOT_KEYS,
  IN_PRODUCTION_STATUSES,
  VideoQuotaError,
  autopilotRetryCount,
  claimVideoForEpisode,
  countVideosSince,
  enforceSpendGuard,
  findPublishableYouTubeAccount,
  getAutopilotAllowance,
  getCurrentSubscription,
  passesQualityGate,
} from "@channelbase/ai";
import {
  AUTOPILOT_MAX_RETRIES,
  AUTOPILOT_RETRY_DELAY_MS,
  AUTOPILOT_STALL_MS,
  autopilotVideosDue,
} from "@channelbase/shared";
import { createLogger } from "@channelbase/logger";
import { enqueueNext } from "../lib/job-run.js";
import { createEpisodeFromPlanItem, nextUnusedPlanItem } from "../lib/plan-episodes.js";
import { publishEpisodeProgress } from "../lib/pubsub.js";

const log = createLogger("worker:autopilot");

type AutopilotChannel = Prisma.ChannelGetPayload<{ include: { user: { select: { id: true; role: true } } } }>;

/**
 * One pass of the autopilot: for every built channel in AUTOPILOT mode it
 *   1. marks episodes whose production stalled (worker restart, lost job) as failed,
 *   2. retries failed productions a limited number of times (free: the video was already counted),
 *   3. publishes finished videos that pass the quality gate to the connected YouTube channel,
 *   4. starts the next video when the plan's pace allows it (one per account per pass), and
 *   5. plans the next month of ideas when the content calendar runs out.
 * Nothing new starts or is retried while the admin's monthly spend cap is reached.
 * Every queued job carries an idempotency key, so two overlapping passes can't double-start,
 * double-retry or double-publish anything.
 */
export async function runAutopilotTick(now = new Date()): Promise<void> {
  const channels = await prisma.channel.findMany({
    where: { approvalMode: "AUTOPILOT", status: "ACTIVE", deletedAt: null },
    include: { user: { select: { id: true, role: true } } },
    orderBy: { createdAt: "asc" },
  });
  if (channels.length === 0) return;

  for (const channel of channels) {
    await step("recover stalled", channel, () => recoverStalledEpisodes(channel, now));
    await step("retry failed", channel, () => retryFailedEpisodes(channel, now));
    await step("publish ready", channel, () => publishReadyEpisodes(channel));
  }

  const byUser = new Map<string, AutopilotChannel[]>();
  for (const channel of channels) byUser.set(channel.userId, [...(byUser.get(channel.userId) ?? []), channel]);
  for (const userChannels of byUser.values()) {
    try {
      await startNextVideo(userChannels, now);
    } catch (err) {
      log.error({ err, userId: userChannels[0]!.userId }, "autopilot failed to start the next video");
    }
  }
}

async function step(name: string, channel: AutopilotChannel, fn: () => Promise<void>) {
  try {
    await fn();
  } catch (err) {
    log.error({ err, channelId: channel.id, step: name }, "autopilot step failed");
  }
}

async function recoverStalledEpisodes(channel: AutopilotChannel, now: Date) {
  const stalledBefore = new Date(now.getTime() - AUTOPILOT_STALL_MS);
  const candidates = await prisma.episode.findMany({
    where: { channelId: channel.id, deletedAt: null, status: { in: IN_PRODUCTION_STATUSES }, updatedAt: { lt: stalledBefore } },
    select: { id: true },
  });
  for (const { id } of candidates) {
    const recentJob = await prisma.jobRun.findFirst({ where: { episodeId: id, updatedAt: { gte: stalledBefore } }, select: { id: true } });
    if (recentJob) continue;
    const message = "Production stalled; autopilot will retry it.";
    await prisma.$transaction([
      prisma.jobRun.updateMany({ where: { episodeId: id, status: { in: ["PENDING", "RUNNING", "RETRYING"] } }, data: { status: "FAILED", error: message } }),
      prisma.episode.update({ where: { id }, data: { status: "FAILED", lastError: message } }),
    ]);
    await publishEpisodeProgress({ episodeId: id, status: "FAILED", progress: 0, error: message, timestamp: now.toISOString() });
    log.warn({ episodeId: id, channelId: channel.id }, "autopilot marked a stalled episode as failed");
  }
}

async function retryFailedEpisodes(channel: AutopilotChannel, now: Date) {
  const failed = await prisma.episode.findMany({
    where: {
      channelId: channel.id,
      deletedAt: null,
      status: "FAILED",
      productionStartedAt: { not: null },
      updatedAt: { lt: new Date(now.getTime() - AUTOPILOT_RETRY_DELAY_MS) },
    },
    select: { id: true },
  });
  if (failed.length === 0) return;
  // A retry pays for the failed stages again, so it waits while the spend cap is reached.
  if ((await enforceSpendGuard(channel.userId, now)).blocked) return;
  for (const { id } of failed) {
    const attempt = await autopilotRetryCount(id);
    if (attempt >= AUTOPILOT_MAX_RETRIES) continue;
    // Same rule as the "Retry production" button: resume from the visuals if the script and
    // scenes exist (stages reuse READY assets), otherwise start over from the script.
    const resume = (await prisma.scene.count({ where: { episodeId: id, directorSpec: { not: Prisma.DbNull } } })) > 0;
    // Taking the episode out of FAILED first means the creator's own Retry click can't run it twice.
    const taken = await prisma.episode.updateMany({ where: { id, status: "FAILED" }, data: { status: resume ? "ASSET_GENERATION" : "PLANNED", lastError: null } });
    if (taken.count === 0) continue;
    await enqueueNext(
      resume ? "GENERATE_IMAGE" : "GENERATE_SCRIPT",
      { episodeId: id, channelId: channel.id },
      { idempotencyKey: `${AUTOPILOT_KEYS.retryPrefix(id)}${attempt + 1}` },
    );
    log.info({ episodeId: id, channelId: channel.id, attempt: attempt + 1, resume }, "autopilot retrying a failed episode");
  }
}

async function publishReadyEpisodes(channel: AutopilotChannel) {
  const account = await findPublishableYouTubeAccount(channel.id);
  if (!account || account.userId !== channel.userId) return;

  const ready = await prisma.episode.findMany({
    where: { channelId: channel.id, deletedAt: null, status: "READY", jobRuns: { none: { jobType: "PUBLISH_VIDEO" } } },
    select: { id: true, qualityReviews: { orderBy: { createdAt: "desc" }, take: 1, select: { overallScore: true, riskCategories: true } } },
    orderBy: [{ targetPublishDate: "asc" }, { createdAt: "asc" }],
  });
  for (const episode of ready) {
    // A flagged video waits for the creator's own Publish click (the channel page lists it).
    if (!passesQualityGate(episode.qualityReviews[0] ?? null)) continue;
    // Claim the episode first so the creator's Publish button and this pass can't both upload it.
    const claimed = await prisma.episode.updateMany({ where: { id: episode.id, status: "READY" }, data: { status: "SCHEDULED" } });
    if (claimed.count === 0) continue;
    // Uploads are never retried automatically: a retry after a half-finished upload could publish twice.
    const jobRunId = await enqueueNext(
      "PUBLISH_VIDEO",
      { episodeId: episode.id, channelId: channel.id, platformAccountId: account.id },
      { idempotencyKey: AUTOPILOT_KEYS.publish(episode.id), maxAttempts: 1 },
    );
    if (!jobRunId) {
      await prisma.episode.update({ where: { id: episode.id }, data: { status: "READY" } });
      continue;
    }
    log.info({ episodeId: episode.id, channelId: channel.id }, "autopilot publishing a finished video");
  }
}

/** Starts at most one video per account per pass, on the channel that has waited longest. */
async function startNextVideo(channels: AutopilotChannel[], now: Date) {
  const user = channels[0]!.user;
  const allowance = await getAutopilotAllowance(user, now);
  if (!allowance) return;
  const used = await countVideosSince(user.id, allowance.periodStart);
  if (used >= autopilotVideosDue(allowance, now)) return;
  // The admin's monthly spend cap stops new videos (it also emails the admins the first time).
  if ((await enforceSpendGuard(user.id, now)).blocked) return;

  const candidates: { channel: AutopilotChannel; lastStartedAt: number }[] = [];
  for (const channel of channels) {
    // Nothing is made until there's a YouTube channel to publish it to.
    const account = await findPublishableYouTubeAccount(channel.id);
    if (!account || account.userId !== channel.userId) continue;
    // One video at a time per channel keeps provider load and spend predictable.
    const busy = await prisma.episode.count({ where: { channelId: channel.id, deletedAt: null, status: { in: IN_PRODUCTION_STATUSES } } });
    if (busy > 0) continue;
    const last = await prisma.episode.findFirst({ where: { channelId: channel.id, productionStartedAt: { not: null } }, orderBy: { productionStartedAt: "desc" }, select: { productionStartedAt: true } });
    candidates.push({ channel, lastStartedAt: last?.productionStartedAt?.getTime() ?? 0 });
  }
  candidates.sort((a, b) => a.lastStartedAt - b.lastStartedAt);

  for (const { channel } of candidates) {
    const episode = await nextIdeaEpisode(channel);
    if (!episode) continue;

    // Taking the episode out of IDEA first means the creator's own Start click can't run it twice.
    const taken = await prisma.episode.updateMany({ where: { id: episode.id, status: "IDEA" }, data: { status: "PLANNED", lastError: null } });
    if (taken.count === 0) continue;
    try {
      if (user.role === "ADMIN" && !(await getCurrentSubscription(user.id))?.plan.videosPerMonth) {
        // Admins produce without a plan (as in the API); the calendar-month allowance above paces them.
        await prisma.episode.updateMany({ where: { id: episode.id, productionStartedAt: null }, data: { productionStartedAt: now } });
      } else {
        await claimVideoForEpisode({ id: episode.id, productionStartedAt: episode.productionStartedAt, channel: { userId: user.id } });
      }
    } catch (err) {
      await prisma.episode.update({ where: { id: episode.id }, data: { status: "IDEA" } });
      if (err instanceof VideoQuotaError) return;
      throw err;
    }

    await enqueueNext("GENERATE_SCRIPT", { episodeId: episode.id, channelId: channel.id }, { idempotencyKey: AUTOPILOT_KEYS.start(episode.id) });
    log.info({ episodeId: episode.id, channelId: channel.id, used: used + 1, limit: allowance.limit }, "autopilot started a new video");
    return;
  }
}

/**
 * The channel's next unstarted idea: an existing IDEA episode, else one made from the next
 * unused content-plan item. When the calendar is used up it asks for the next one (made by
 * the GENERATE_CONTENT_PLAN job) and returns null; the next pass picks up the new ideas.
 */
async function nextIdeaEpisode(channel: AutopilotChannel) {
  const idea = await prisma.episode.findFirst({
    where: { channelId: channel.id, deletedAt: null, status: "IDEA", productionStartedAt: null },
    orderBy: [{ targetPublishDate: { sort: "asc", nulls: "last" } }, { createdAt: "asc" }],
  });
  if (idea) return idea;

  const item = await nextUnusedPlanItem(channel.id);
  if (item) return createEpisodeFromPlanItem(channel.id, item);

  const latestPlan = await prisma.contentPlan.findFirst({ where: { channelId: channel.id }, orderBy: { createdAt: "desc" }, select: { id: true } });
  const jobRunId = await enqueueNext(
    "GENERATE_CONTENT_PLAN",
    { channelId: channel.id },
    // One request per calendar day at most, so a failing generation doesn't re-run every pass.
    { idempotencyKey: `${AUTOPILOT_KEYS.plan(channel.id, latestPlan?.id ?? "none")}:${new Date().toISOString().slice(0, 10)}` },
  );
  if (jobRunId) log.info({ channelId: channel.id }, "autopilot asked for the next content calendar");
  return null;
}

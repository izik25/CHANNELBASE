import { Queue, Worker, type Job } from "bullmq";
import { env } from "@channelbase/config";
import { AUTOPILOT_TICK_MS } from "@channelbase/shared";
import { createLogger } from "@channelbase/logger";
import type { JobType } from "@channelbase/shared";
import { QUEUE_NAME, connection } from "./lib/queue.js";
import { processCreateChannel } from "./processors/create-channel.js";
import { processGenerateBrand } from "./processors/generate-brand.js";
import { processGenerateCharacters } from "./processors/generate-characters.js";
import { processGenerateContentPlan } from "./processors/generate-content-plan.js";
import { processGenerateScript } from "./processors/generate-script.js";
import { processBreakdownEpisode } from "./processors/breakdown-episode.js";
import { processGenerateImage } from "./processors/generate-image.js";
import { processGenerateVoice } from "./processors/generate-voice.js";
import { processGenerateVideo } from "./processors/generate-video.js";
import { processGenerateMusic } from "./processors/generate-music.js";
import { processAssembleVideo } from "./processors/assemble-video.js";
import { processGenerateThumbnail } from "./processors/generate-thumbnail.js";
import { processGenerateMetadata } from "./processors/generate-metadata.js";
import { processPublishVideo } from "./processors/publish-video.js";
import { runAutopilotTick } from "./autopilot/scheduler.js";
import { withLLMUsage } from "@channelbase/providers";
import { recordJobLLMUsage } from "./lib/llm-usage.js";

const log = createLogger("worker");

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const handlers: Record<JobType, (payload: any) => Promise<void>> = {
  CREATE_CHANNEL: processCreateChannel,
  GENERATE_BRAND: processGenerateBrand,
  GENERATE_CHARACTERS: processGenerateCharacters,
  GENERATE_CONTENT_PLAN: processGenerateContentPlan,
  GENERATE_SCRIPT: processGenerateScript,
  BREAKDOWN_EPISODE: processBreakdownEpisode,
  GENERATE_IMAGE: processGenerateImage,
  GENERATE_VIDEO: processGenerateVideo,
  GENERATE_VOICE: processGenerateVoice,
  GENERATE_MUSIC: processGenerateMusic,
  ASSEMBLE_VIDEO: processAssembleVideo,
  GENERATE_THUMBNAIL: processGenerateThumbnail,
  GENERATE_METADATA: processGenerateMetadata,
  PUBLISH_VIDEO: processPublishVideo,
};

/** Not a JobType: the autopilot pass is a recurring scheduler job with no JobRun row of its own. */
const AUTOPILOT_TICK = "AUTOPILOT_TICK";

async function runAutopilotPass() {
  if (env.AUTOPILOT_PAUSED) return;
  // Only one pass at a time, even with several worker processes or a slow pass.
  const locked = await connection.set("autopilot:tick-lock", String(process.pid), "PX", AUTOPILOT_TICK_MS - 10_000, "NX");
  if (!locked) return;
  try {
    await runAutopilotTick();
  } finally {
    await connection.del("autopilot:tick-lock");
  }
}

const worker = new Worker(
  QUEUE_NAME,
  async (job: Job) => {
    if (job.name === AUTOPILOT_TICK) {
      await runAutopilotPass();
      return;
    }
    const handler = handlers[job.name as JobType];
    if (!handler) {
      log.error({ jobName: job.name, jobId: job.id }, "no handler registered for job type");
      return;
    }
    log.info({ jobName: job.name, jobId: job.id }, "processing job");
    // Every LLM call the job makes is recorded against the channel's owner (the spend guard counts it).
    await withLLMUsage(
      () => handler(job.data),
      (usage) => recordJobLLMUsage(job.name, job.data, usage).catch((err) => log.error({ err, jobName: job.name }, "failed to record LLM usage")),
    );
  },
  { connection, concurrency: 4 },
);

worker.on("failed", (job, err) => {
  log.error({ jobId: job?.id, jobName: job?.name, err: err.message }, "job threw unhandled error (processor should have caught this internally)");
});

worker.on("ready", () => log.info("worker ready and listening for jobs"));

// Upserting is idempotent: every worker start (re)declares the same single recurring job.
const schedulerQueue = new Queue(QUEUE_NAME, { connection });
schedulerQueue
  .upsertJobScheduler("autopilot", { every: AUTOPILOT_TICK_MS }, { name: AUTOPILOT_TICK, opts: { removeOnComplete: 50, removeOnFail: 50 } })
  .then(() => log.info({ everyMs: AUTOPILOT_TICK_MS, paused: env.AUTOPILOT_PAUSED }, "autopilot scheduler registered"))
  .catch((err) => log.error({ err }, "failed to register the autopilot scheduler"));

process.on("SIGTERM", async () => {
  log.info("SIGTERM received, closing worker gracefully");
  await worker.close();
  process.exit(0);
});

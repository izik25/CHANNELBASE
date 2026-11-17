import { Queue } from "bullmq";
import { Redis } from "ioredis";
import { env } from "@channelbase/config";
import { AUTOPILOT_KICK_JOB, type JobType } from "@channelbase/shared";

/**
 * Single BullMQ queue shared by the API (producer) and the worker
 * (consumer). Job identity is carried by `job.name` (a JobType) rather than
 * one queue per type — this keeps queue wiring trivial while JobRun rows in
 * Postgres remain the actual source of truth for status/progress (see
 * docs/PRODUCTION_PIPELINE.md).
 */
export const QUEUE_NAME = "channelbase-jobs";

export const connection = new Redis(env.REDIS_URL, { maxRetriesPerRequest: null });

export const jobsQueue = new Queue(QUEUE_NAME, { connection });

export interface EnqueueJobPayload {
  jobRunId: string;
  [key: string]: unknown;
}

/**
 * Asks the worker for an autopilot pass now instead of at the next 5-minute tick. Kicks within the
 * same few seconds collapse into one; never throws, since it's only a speed-up.
 */
export async function kickAutopilot(): Promise<void> {
  await jobsQueue
    .add(AUTOPILOT_KICK_JOB, {}, { jobId: `autopilot-kick-${Math.floor(Date.now() / 5000)}`, attempts: 8, backoff: { type: "fixed", delay: 15_000 }, removeOnComplete: true, removeOnFail: 50 })
    .catch(() => undefined);
}

export async function enqueueJob(jobType: JobType, payload: EnqueueJobPayload, opts?: { delay?: number }): Promise<void> {
  await jobsQueue.add(jobType, payload, {
    jobId: payload.jobRunId,
    attempts: 1, // JobRun-level retry policy is driven by the worker's own retry logic, not BullMQ's
    delay: opts?.delay,
    removeOnComplete: 500,
    removeOnFail: 500,
  });
}

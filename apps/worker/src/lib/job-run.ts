import { Prisma, prisma } from "@channelbase/database";
import { AUTOPILOT_KICK_JOB, type JobType } from "@channelbase/shared";
import { createLogger } from "@channelbase/logger";
import { Queue } from "bullmq";
import { QUEUE_NAME, connection } from "./queue.js";

const log = createLogger("worker:job-run");
const queue = new Queue(QUEUE_NAME, { connection });

/** An autopilot pass now rather than at the next tick (see AUTOPILOT_KICK_JOB). Never throws. */
export async function kickAutopilot(): Promise<void> {
  await queue
    .add(AUTOPILOT_KICK_JOB, {}, { jobId: `autopilot-kick-${Math.floor(Date.now() / 5000)}`, attempts: 8, backoff: { type: "fixed", delay: 15_000 }, removeOnComplete: true, removeOnFail: 50 })
    .catch((err) => log.warn({ err }, "failed to queue an autopilot kick"));
}

export async function markRunning(jobRunId: string, stage?: string): Promise<void> {
  await prisma.jobRun.update({
    where: { id: jobRunId },
    data: { status: "RUNNING", startedAt: new Date(), stage, attemptCount: { increment: 1 } },
  });
}

export async function markProgress(jobRunId: string, progress: number, stage?: string): Promise<void> {
  await prisma.jobRun.update({ where: { id: jobRunId }, data: { progress, stage } });
}

export async function markCompleted(jobRunId: string, result?: Record<string, unknown>): Promise<void> {
  await prisma.jobRun.update({
    where: { id: jobRunId },
    data: { status: "COMPLETED", progress: 100, completedAt: new Date(), result: result as Prisma.InputJsonValue | undefined },
  });
}

/**
 * Marks a JobRun failed. If attempts remain, re-enqueues with exponential
 * backoff and sets status back to PENDING/RETRYING instead of a terminal
 * FAILED — the admin "retry failed job" action is only needed once attempts
 * are exhausted. Returns true when another attempt was scheduled.
 */
export async function markFailedOrRetry(jobRunId: string, jobType: JobType, payload: Record<string, unknown>, error: unknown): Promise<boolean> {
  const message = error instanceof Error ? error.message : String(error);
  const jobRun = await prisma.jobRun.findUniqueOrThrow({ where: { id: jobRunId } });

  if (jobRun.attemptCount < jobRun.maxAttempts) {
    await prisma.jobRun.update({ where: { id: jobRunId }, data: { status: "RETRYING", error: message } });
    const delayMs = 2 ** jobRun.attemptCount * 2000;
    log.warn({ jobRunId, jobType, attempt: jobRun.attemptCount, delayMs }, "job failed, retrying with backoff");
    await queue.add(jobType, payload, { jobId: `${jobRunId}-retry-${jobRun.attemptCount}`, delay: delayMs, removeOnComplete: 500, removeOnFail: 500 });
    return true;
  }
  await prisma.jobRun.update({ where: { id: jobRunId }, data: { status: "FAILED", error: message } });
  log.error({ jobRunId, jobType, error: message }, "job failed permanently after exhausting retries");
  return false;
}

export interface EnqueueOptions {
  /** A second enqueue with the same key is skipped (returns null) — used by autopilot so a job is never queued twice. */
  idempotencyKey?: string;
  maxAttempts?: number;
}

/** Creates the JobRun row and queues the job; returns its id, or null when `idempotencyKey` was already used. */
export async function enqueueNext(jobType: JobType, payload: Record<string, unknown> & { jobRunId?: string }, options: EnqueueOptions = {}): Promise<string | null> {
  let jobRun;
  try {
    jobRun = await prisma.jobRun.create({
      data: {
        jobType,
        entityId: (payload.episodeId as string | undefined) ?? (payload.channelId as string | undefined) ?? "unknown",
        channelId: payload.channelId as string | undefined,
        episodeId: payload.episodeId as string | undefined,
        payload: payload as Prisma.InputJsonValue,
        status: "PENDING",
        idempotencyKey: options.idempotencyKey,
        maxAttempts: options.maxAttempts ?? 3,
      },
    });
  } catch (err) {
    if (options.idempotencyKey && err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") return null;
    throw err;
  }
  await queue.add(jobType, { ...payload, jobRunId: jobRun.id }, { jobId: jobRun.id, removeOnComplete: 500, removeOnFail: 500 });
  return jobRun.id;
}

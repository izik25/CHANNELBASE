import { prisma } from "@channelbase/database";
import { DEFAULT_JOB_SECONDS, EPISODE_JOB_CHAIN, remainingChainMs, type EtaJob, type ProductionEta } from "@channelbase/shared";

/** Runs per job type the median is taken over, and how many are needed before it replaces the default. */
const SAMPLE_SIZE = 20;
const MIN_SAMPLES = 3;
const CACHE_MS = 10 * 60 * 1000;

let cache: { at: number; seconds: Record<EtaJob, number> } | null = null;

const median = (values: number[]) => {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
};

/** Typical seconds per job: the median of recent completed runs, or the default until there are enough. */
export async function typicalJobSeconds(now = Date.now()): Promise<Record<EtaJob, number>> {
  if (cache && now - cache.at < CACHE_MS) return cache.seconds;
  const jobs = Object.keys(DEFAULT_JOB_SECONDS) as EtaJob[];
  const samples = await Promise.all(
    jobs.map((jobType) =>
      prisma.jobRun.findMany({
        where: { jobType, status: "COMPLETED", startedAt: { not: null }, completedAt: { not: null } },
        orderBy: { completedAt: "desc" },
        take: SAMPLE_SIZE,
        select: { startedAt: true, completedAt: true },
      }),
    ),
  );
  const seconds = { ...DEFAULT_JOB_SECONDS };
  jobs.forEach((jobType, i) => {
    const durations = samples[i]!.map((r) => (r.completedAt!.getTime() - r.startedAt!.getTime()) / 1000).filter((s) => s >= 0);
    if (durations.length >= MIN_SAMPLES) seconds[jobType] = Math.max(1, Math.round(median(durations)));
  });
  cache = { at: now, seconds };
  return seconds;
}

/** When the current production run of an episode began and when it should finish; null when nothing is running. */
export async function episodeEta(episodeId: string, now = new Date()): Promise<ProductionEta | null> {
  const runs = await prisma.jobRun.findMany({
    where: { episodeId, jobType: { in: [...EPISODE_JOB_CHAIN] } },
    orderBy: { createdAt: "asc" },
    select: { jobType: true, status: true, startedAt: true, completedAt: true, createdAt: true },
  });
  // A retry starts a fresh run after the failed one; only time since then counts.
  let lastFailed = -1;
  runs.forEach((run, i) => {
    if (run.status === "FAILED") lastFailed = i;
  });
  const current = runs.slice(lastFailed + 1);
  const latest = current[current.length - 1];
  if (!latest) return null;

  const typical = await typicalJobSeconds(now.getTime());
  let index = EPISODE_JOB_CHAIN.indexOf(latest.jobType as (typeof EPISODE_JOB_CHAIN)[number]);
  let jobStart = latest.startedAt ?? latest.createdAt;
  if (latest.status === "COMPLETED") {
    // Between two jobs: the next one is about to start.
    index += 1;
    jobStart = latest.completedAt ?? now;
  }
  const remaining = remainingChainMs(typical, index, now.getTime() - jobStart.getTime());
  return { startedAt: current[0]!.createdAt.toISOString(), estimatedEndAt: new Date(now.getTime() + remaining).toISOString() };
}

/** The same for a channel build, which is one job with its own stages. */
export async function channelBuildEta(channelId: string): Promise<ProductionEta | null> {
  const run = await prisma.jobRun.findFirst({
    where: { channelId, jobType: "CREATE_CHANNEL" },
    orderBy: { createdAt: "desc" },
    select: { startedAt: true, createdAt: true },
  });
  if (!run) return null;
  const typical = await typicalJobSeconds();
  const startedAt = run.createdAt;
  const start = (run.startedAt ?? run.createdAt).getTime();
  return { startedAt: startedAt.toISOString(), estimatedEndAt: new Date(start + typical.CREATE_CHANNEL * 1000).toISOString() };
}

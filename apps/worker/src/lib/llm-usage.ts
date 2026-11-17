import { prisma } from "@channelbase/database";
import { UsageRecorder } from "@channelbase/ai";
import type { LLMUsage } from "@channelbase/providers";
import { createLogger } from "@channelbase/logger";

const log = createLogger("worker:llm-usage");
const usageRecorder = new UsageRecorder();

/**
 * Records the LLM tokens one job used as UsageEvents (one per provider/model), owned by the
 * account whose channel or episode the job worked on. Media calls record their own usage in
 * services/asset-generation.ts; this fills the gap for scripts, plans, metadata and reviews.
 */
export async function recordJobLLMUsage(jobName: string, payload: Record<string, unknown>, usage: LLMUsage[]): Promise<void> {
  const channelId = typeof payload.channelId === "string" ? payload.channelId : undefined;
  const episodeId = typeof payload.episodeId === "string" ? payload.episodeId : undefined;
  const owner = channelId
    ? await prisma.channel.findUnique({ where: { id: channelId }, select: { id: true, userId: true } })
    : episodeId
      ? (await prisma.episode.findUnique({ where: { id: episodeId }, select: { channel: { select: { id: true, userId: true } } } }))?.channel
      : null;
  if (!owner) {
    log.warn({ jobName, calls: usage.length }, "LLM usage with no channel or episode to charge it to — not recorded");
    return;
  }

  const byModel = new Map<string, LLMUsage>();
  for (const u of usage) {
    const key = `${u.provider}:${u.model}`;
    const sum = byModel.get(key) ?? { ...u, inputTokens: 0, outputTokens: 0 };
    sum.inputTokens += u.inputTokens;
    sum.outputTokens += u.outputTokens;
    byModel.set(key, sum);
  }
  for (const u of byModel.values()) {
    await usageRecorder.record({
      userId: owner.userId,
      channelId: owner.id,
      episodeId,
      provider: u.provider,
      providerModel: u.model,
      operation: `llm:${jobName}`,
      inputTokens: u.inputTokens,
      outputTokens: u.outputTokens,
    });
  }
}

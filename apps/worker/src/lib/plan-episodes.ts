import { prisma } from "@channelbase/database";
import type { ContentPlanItem } from "@channelbase/database";

/** Turns a content-plan item into an IDEA episode; a second call for the same item returns the existing one. */
export async function createEpisodeFromPlanItem(channelId: string, item: ContentPlanItem) {
  return prisma.episode.upsert({
    where: { contentPlanItemId: item.id },
    update: {},
    create: {
      channelId,
      contentPlanItemId: item.id,
      title: item.titleIdea,
      format: item.format,
      targetDurationSeconds: item.targetDurationSeconds,
      targetPublishDate: item.targetPublishDate,
      hook: item.hook,
      summary: item.concept,
      status: "IDEA",
    },
  });
}

/** The channel's next plan item that has no episode yet, earliest date first. */
export function nextUnusedPlanItem(channelId: string) {
  return prisma.contentPlanItem.findFirst({
    where: { contentPlan: { channelId }, episode: { is: null } },
    orderBy: [{ targetPublishDate: "asc" }, { createdAt: "asc" }],
  });
}

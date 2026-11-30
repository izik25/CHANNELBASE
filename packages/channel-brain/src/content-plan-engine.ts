import { clampVideoSeconds, contentPlanDraftSchema, isSerialized, MAX_VIDEO_SECONDS, type ChannelSpec, type ContentPlanDraft } from "@channelbase/shared";
import type { LLMProvider } from "@channelbase/providers";

/** The creator asked for one continuing story rather than standalone videos. */
const SERIES_RULES = `This channel tells ONE continuing story, not standalone videos. The LONG_VIDEO items are consecutive
chapters in publish order: each concept says exactly what happens in that chapter and picks up where the previous
chapter ended, the same characters carry through, and each chapter ends on a hook that makes viewers want the next.
Put the chapter number in the titleIdea (e.g. "Part 3: ...") and set series to the story's name on every chapter.
SHORT items are teasers or recaps of those chapters, never new plot.`;

const SYSTEM_PROMPT = `You are the Content Plan Engine. Given a ChannelSpec, produce a concrete content calendar for
the requested period covering both long-form videos and Shorts at the channel's stated cadence.
Every item needs a real, specific titleIdea and hook — not a generic placeholder — that a viewer
scrolling YouTube would actually click. Distribute items evenly across contentPillars and spread
targetPublishDate across the period.`;

export class ContentPlanEngine {
  constructor(private readonly llm: LLMProvider) {}

  /** `avoidTitles`: ideas the channel already has, so a follow-up calendar doesn't repeat them. */
  async generate(spec: ChannelSpec, periodStart: Date, periodEnd: Date, avoidTitles: string[] = []): Promise<ContentPlanDraft> {
    const days = Math.max(1, Math.round((periodEnd.getTime() - periodStart.getTime()) / 86_400_000));
    const weeks = Math.max(1, Math.round(days / 7));
    const longVideoCount = spec.contentStrategy.episodesPerWeek * weeks;
    const shortCount = spec.contentStrategy.shortsPerWeek * weeks;
    const serialized = isSerialized(spec);

    const prompt = `Channel: ${spec.identity.channelName} — ${spec.identity.tagline}
Content pillars: ${spec.contentPillars.join(", ")}
Series ideas: ${spec.contentStrategy.seriesIdeas.join(", ") || "none yet — invent 1-2"}
Period: ${periodStart.toISOString().slice(0, 10)} to ${periodEnd.toISOString().slice(0, 10)} (${days} days)
Target: ${longVideoCount} LONG_VIDEO items (~${clampVideoSeconds(spec.contentStrategy.episodeLengthTargetSeconds)}s each) and
${shortCount} SHORT items (~${clampVideoSeconds(spec.contentStrategy.shortLengthTargetSeconds)}s each), spread across the period
on these days when possible: ${spec.publishingStrategy.bestPublishingDays.join(", ") || "any"}.

Every video is at most ${MAX_VIDEO_SECONDS} seconds long: no item's targetDurationSeconds may exceed ${MAX_VIDEO_SECONDS}, so pick
ideas that land in under a minute.
Generate exactly ${longVideoCount + shortCount} items total (periodStart/periodEnd should match the period above).${
      serialized ? `\n\n${SERIES_RULES}` : ""
    }${
      avoidTitles.length
        ? serialized
          ? `

The story so far: these chapters are already planned, in order. Continue the story from the last one; never retell or
repeat any of them:
${avoidTitles.map((t) => `- ${t}`).join("\n")}`
          : `

The channel has already covered or planned these ideas. Every new item must be clearly different from all of them:
${avoidTitles.map((t) => `- ${t}`).join("\n")}`
        : ""
    }`;

    const draft = await this.llm.generateStructured({
      systemPrompt: SYSTEM_PROMPT,
      prompt,
      schema: contentPlanDraftSchema,
      maxTokens: 4096,
    });
    const plan = contentPlanDraftSchema.parse(draft);
    return { ...plan, items: plan.items.map((item) => ({ ...item, targetDurationSeconds: clampVideoSeconds(item.targetDurationSeconds) })) };
  }
}

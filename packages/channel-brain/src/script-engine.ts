import { MOTION_SCENES_PER_VIDEO, isSerialized, speaksAloud, clampVideoSeconds, countSpokenWords, episodeScriptSchema, formatShowsPresenter, hebrewSpeechRules, isHebrewLanguage, productionStyleOf, spokenWordBudget, type BrandBible, type ProductionStyle, type ChannelSpec, type CharacterDraft, type ContentPlanItem, type EpisodeScript, type StoryBible, type WorldDraft } from "@channelbase/shared";
import type { LLMProvider } from "@channelbase/providers";

const SYSTEM_PROMPT = `You are the Script Engine. Write a complete, scene-by-scene episode script grounded in the
channel's brand, characters, world and story bible. Do not just write prose — break the episode
into discrete Scenes, each with a purpose, action, dialogue lines attributed to specific
characters, narration, emotion, a visual format, a concrete visualDescription usable for image
generation, and a transition. Videos feel like native short-form content (Reels, TikTok, Shorts):
fast, personal, hook first. Keep language, pacing and themes appropriate for the target audience age range
and consistent with all safety rules and forbidden story elements.`;

export class ScriptEngine {
  constructor(private readonly llm: LLMProvider) {}

  async generateScript(params: {
    spec: ChannelSpec;
    brand: BrandBible;
    storyBible: StoryBible;
    characters: CharacterDraft[];
    worlds: WorldDraft[];
    contentPlanItem: Pick<ContentPlanItem, "titleIdea" | "concept" | "hook" | "targetDurationSeconds" | "format">;
    /** A continuing story's earlier episodes, oldest first, so this one picks up where they left off. */
    storySoFar?: Array<{ title: string; summary: string | null }>;
  }): Promise<EpisodeScript> {
    const { spec, storyBible, characters, worlds, contentPlanItem, storySoFar = [] } = params;
    // Every video is capped at one minute; the narration's length is what sets the real duration.
    const targetSeconds = clampVideoSeconds(contentPlanItem.targetDurationSeconds);
    const wordBudget = spokenWordBudget(targetSeconds);
    const style = productionStyleOf(spec);

    const prompt = `Channel: ${spec.identity.channelName}, tone: ${spec.positioning.tone}
Audience: ages ${spec.audience.targetAgeMin}-${spec.audience.targetAgeMax}
Story premise: ${storyBible.premise}
Characters available: ${characters.map((c) => `${c.name} (${c.role}, speaks: ${c.personality.speechStyle})`).join("; ") || "none — narration-driven"}
Worlds/locations available: ${worlds.flatMap((w) => w.locations.map((l) => l.name)).join(", ") || "none — describe settings freely"}
Forbidden story elements: ${storyBible.forbiddenStoryElements.join("; ") || "none specified"}

Episode brief:
Title idea: ${contentPlanItem.titleIdea}
Concept: ${contentPlanItem.concept}
Hook: ${contentPlanItem.hook}
Target duration: ${targetSeconds} seconds — a HARD maximum; the finished video must not exceed it.
Format: ${contentPlanItem.format}
${isSerialized(spec) ? `
${seriesRules(storySoFar)}
` : ""}${speaksAloud(spec) ? "" : `
${CAPTIONS_ONLY_RULES}
`}
${visualFormatRules(style)}
${isHebrewLanguage(spec.identity.language) ? `
Hebrew: ${hebrewSpeechRules(style.presenter?.gender)}
` : ""}
Write the full script with ${targetSeconds > 40 ? "3-5" : "2-4"} scenes whose combined durationEstimateSeconds is at most
${targetSeconds}. Everything spoken aloud — all narration plus all dialogue lines, across every scene —
must total at most ${wordBudget} words (about ${targetSeconds} seconds at a natural pace), written in the
channel's language (${spec.identity.language}). Open with the hook in the first seconds and keep every line tight. Only reference
characterNames and locationName values from the lists above (or "Narrator"/a generic setting if none are available;
in talking_head and split_screen scenes the speaker is the creator — use characterName "Presenter").`;

    let script = episodeScriptSchema.parse(await this.llm.generateStructured({ systemPrompt: SYSTEM_PROMPT, prompt, schema: episodeScriptSchema, maxTokens: 6144 }));
    // Models overshoot word limits; one rewrite with the exact count usually fixes it.
    const words = countSpokenWords(script);
    if (words > wordBudget * 1.1) {
      const retry = `${prompt}

Your previous draft had ${words} spoken words — far over the ${wordBudget}-word limit, so the video would run past ${targetSeconds} seconds. Rewrite it shorter: at most ${wordBudget} spoken words in total.`;
      script = episodeScriptSchema.parse(await this.llm.generateStructured({ systemPrompt: SYSTEM_PROMPT, prompt: retry, schema: episodeScriptSchema, maxTokens: 6144 }));
    }
    return script;
  }
}

/** No voice at all: whatever would be spoken is shown as captions over music. */
const CAPTIONS_ONLY_RULES = `Captions only: nobody speaks in this video. Everything in narration and dialogue is shown as on-screen
captions over music, so write it to be read: short, punchy lines, one idea per line, no filler words. Dialogue lines
read as captions too, so keep them very short.`;

/** A continuing story: this episode is the next chapter. */
function seriesRules(storySoFar: Array<{ title: string; summary: string | null }>): string {
  const previous = storySoFar.map((e, i) => `${i + 1}. ${e.title}${e.summary ? ` — ${e.summary}` : ""}`);
  return [
    "This channel tells ONE continuing story and this episode is its next chapter. Keep characters, names and facts",
    "consistent with what came before, and end on a hook that makes viewers want the next chapter.",
    previous.length
      ? `The story so far, oldest first:\n${previous.join("\n")}\nOpen with a one-line recap of where we left off, then continue from there.`
      : "This is the first chapter: introduce the characters and the situation.",
  ].join("\n");
}

const FORMAT_GUIDE: Record<ProductionStyle["formats"][number], string> = {
  talking_head:
    "talking_head — the creator talks straight into their phone camera, selfie framing, like a UGC creator. visualDescription: their expression, gesture and where they are. Best for the hook, opinions, tips and the call to action. Their lines go in narration, first person, to the viewer.",
  split_screen:
    "split_screen — the screen is split: the creator on one half reacting or explaining, the thing they talk about on the other. visualDescription: the creator's half; secondaryVisualDescription: the other half (the product, example, comparison, before/after). Their lines go in narration.",
  broll: "broll — one full-frame shot of the subject itself (a product, a place, a result, an example). visualDescription: that shot. Narration plays over it.",
  ai_motion: `ai_motion — a real moving shot. Expensive: at most ${MOTION_SCENES_PER_VIDEO} per video, only where movement really matters (usually the opening hook). visualDescription: the action and camera move.`,
};

/** The visual formats this channel uses and how to pick one per scene. */
function visualFormatRules(style: ProductionStyle): string {
  return [
    `Visual format — set each scene's "format" to one of these (the channel's formats, most used first):`,
    ...style.formats.map((f) => `- ${FORMAT_GUIDE[f]}`),
    "Mix them so the video keeps moving: never the same format more than twice in a row.",
    style.notes ? `What the creator asked for about the look: ${style.notes}` : "",
    style.formats.some(formatShowsPresenter) && style.presenter ? `The on-camera creator (same person in every video): ${style.presenter.description}.` : "",
  ]
    .filter(Boolean)
    .join("\n");
}

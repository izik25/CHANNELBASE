import { clampVideoSeconds, countSpokenWords, episodeScriptSchema, spokenWordBudget, type BrandBible, type ChannelSpec, type CharacterDraft, type ContentPlanItem, type EpisodeScript, type StoryBible, type WorldDraft } from "@channelbase/shared";
import type { LLMProvider } from "@channelbase/providers";

const SYSTEM_PROMPT = `You are the Script Engine. Write a complete, scene-by-scene episode script grounded in the
channel's brand, characters, world and story bible. Do not just write prose — break the episode
into discrete Scenes, each with a purpose, action, dialogue lines attributed to specific
characters, narration, emotion, a concrete visualDescription usable for image/video generation,
and a transition. Keep language, pacing and themes appropriate for the target audience age range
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
  }): Promise<EpisodeScript> {
    const { spec, storyBible, characters, worlds, contentPlanItem } = params;
    // Every video is capped at one minute; the narration's length is what sets the real duration.
    const targetSeconds = clampVideoSeconds(contentPlanItem.targetDurationSeconds);
    const wordBudget = spokenWordBudget(targetSeconds);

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

Write the full script with ${targetSeconds > 40 ? "3-5" : "2-4"} scenes whose combined durationEstimateSeconds is at most
${targetSeconds}. Everything spoken aloud — all narration plus all dialogue lines, across every scene —
must total at most ${wordBudget} words (about ${targetSeconds} seconds at a natural pace), written in the
channel's language. Open with the hook in the first seconds and keep every line tight. Only reference
characterNames and locationName values from the lists above (or "Narrator"/a generic setting if none are available).`;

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

import { describe, expect, it } from "vitest";
import { applyBriefToSpec, briefForPrompt, burnsCaptions, isSerialized, openBriefSlots, parseChannelBrief, speaksAloud, voiceChoicesFor, type AudioMode, type NarratorVoice } from "../channel-brief.js";

const spec = () => ({
  contentStrategy: { episodesPerWeek: 2, storyFormat: "series" as const },
  voiceStyle: { musicStyle: "lofi", audioMode: "captions_only" as AudioMode | undefined, narratorVoice: undefined as NarratorVoice | undefined },
  productionStyle: {
    formats: ["talking_head", "split_screen", "broll", "ai_motion"],
    presenter: { description: "A 30-year-old woman in her kitchen", gender: "female" },
  },
});

describe("applyBriefToSpec", () => {
  it("clears brief-owned fields the model filled when there was no interview", () => {
    const out = applyBriefToSpec(spec(), null);
    expect(out.contentStrategy.storyFormat).toBeUndefined();
    expect(out.voiceStyle.audioMode).toBeUndefined();
    expect(out.productionStyle).toEqual(spec().productionStyle);
  });

  it("pins the creator's choices and matches the presenter to the narrator", () => {
    const out = applyBriefToSpec(spec(), { structure: "standalone", audio: "voice_and_captions", voice: "man", answers: [] });
    expect(out.contentStrategy.storyFormat).toBe("standalone");
    expect(out.voiceStyle).toMatchObject({ audioMode: "voice_and_captions", narratorVoice: "man" });
    expect(out.productionStyle).toMatchObject({ presenter: { gender: "male" } });
  });

  it("takes the creator off camera for faceless videos and child narrators", () => {
    for (const brief of [{ onScreen: "faceless" as const }, { voice: "girl" as const }]) {
      const out = applyBriefToSpec(spec(), { ...brief, answers: [] });
      expect(out.productionStyle).toEqual({ formats: ["broll", "ai_motion"] });
    }
  });

  it("drops talking heads and the narrator voice when there's no voice", () => {
    const out = applyBriefToSpec(spec(), { audio: "captions_only", voice: "woman", answers: [] });
    expect(out.voiceStyle.narratorVoice).toBeUndefined();
    expect((out.productionStyle as { formats: string[] }).formats).toEqual(["split_screen", "broll", "ai_motion"]);
  });
});

describe("openBriefSlots", () => {
  it("skips answered and asked questions, and the voice when there's no voice", () => {
    expect(openBriefSlots({})).toEqual(["onScreen", "structure", "audio", "voice"]);
    expect(openBriefSlots({ structure: "series", audio: "captions_only" }, ["onScreen"])).toEqual([]);
  });

  it("offers child voices only when nobody is on camera", () => {
    expect(voiceChoicesFor({ onScreen: "creator" })).toEqual(["woman", "man"]);
    expect(voiceChoicesFor({ onScreen: "animated" })).toContain("girl");
  });
});

describe("brief helpers", () => {
  it("reads production switches off the spec, with pre-interview defaults", () => {
    expect(speaksAloud({})).toBe(true);
    expect(burnsCaptions({})).toBe(false);
    expect(speaksAloud({ voiceStyle: { audioMode: "captions_only" } })).toBe(false);
    expect(burnsCaptions({ voiceStyle: { audioMode: "voice_and_captions" } })).toBe(true);
    expect(isSerialized({ contentStrategy: { storyFormat: "series" } })).toBe(true);
  });

  it("parses stored briefs leniently and renders them for the model", () => {
    expect(parseChannelBrief(null)).toBeNull();
    expect(parseChannelBrief({ structure: "nonsense" })).toBeNull();
    const brief = parseChannelBrief({ structure: "series", voice: "girl", answers: [{ question: "Genre?", answer: "Space adventure" }] })!;
    const text = briefForPrompt(brief);
    expect(text).toContain("one continuing story");
    expect(text).toContain("a young girl");
    expect(text).toContain("A: Space adventure");
  });
});

import { describe, expect, it } from "vitest";
import { applyMotionBudget, DEFAULT_PRODUCTION_STYLE, episodeScriptSchema, isHebrewLanguage, productionStyleOf, sceneFormatOf } from "../index.js";

describe("applyMotionBudget", () => {
  const all = DEFAULT_PRODUCTION_STYLE.formats;

  it("keeps only the first ai_motion scene and turns the rest into broll", () => {
    const scenes = [{ format: "ai_motion" as const }, { format: "talking_head" as const }, { format: "ai_motion" as const }, { format: "ai_motion" as const }];
    expect(applyMotionBudget(scenes, all).map((s) => s.format)).toEqual(["ai_motion", "talking_head", "broll", "broll"]);
  });

  it("allows no motion at all when the channel's formats leave it out", () => {
    expect(applyMotionBudget([{ format: "ai_motion" as const }], ["talking_head", "broll"]).map((s) => s.format)).toEqual(["broll"]);
  });

  it("caps an old script whose scenes were all motion", () => {
    const old = episodeScriptSchema.parse({
      title: "t",
      hook: "h",
      summary: "s",
      intro: "i",
      ending: "e",
      cta: "c",
      scenes: [1, 2, 3].map((n) => ({ sceneNumber: n, durationEstimateSeconds: 10, locationName: "x", purpose: "p", action: "a", emotion: "e", visualDescription: "v" })),
    });
    expect(applyMotionBudget(old.scenes, all).map((s) => s.format)).toEqual(["ai_motion", "broll", "broll"]);
  });
});

describe("productionStyleOf / sceneFormatOf", () => {
  it("falls back to the default for specs saved before production styles — without on-camera formats, having no presenter", () => {
    expect(productionStyleOf({})).toEqual({ formats: ["broll", "ai_motion"] });
    expect(productionStyleOf({ productionStyle: { formats: [] } })).toEqual({ formats: ["broll", "ai_motion"] });
  });

  it("drops on-camera formats when no presenter is defined", () => {
    expect(productionStyleOf({ productionStyle: { formats: ["talking_head", "split_screen"] } }).formats).toEqual(["broll", "ai_motion"]);
    expect(productionStyleOf({ productionStyle: { formats: ["talking_head", "broll"] } }).formats).toEqual(["broll"]);
  });

  it("keeps a valid style", () => {
    const style = { formats: ["split_screen" as const], presenter: { description: "Noa, 27, Tel Aviv", gender: "female" as const } };
    expect(productionStyleOf({ productionStyle: style })).toEqual(style);
  });

  it("treats a stored scene spec without a format as motion", () => {
    expect(sceneFormatOf({})).toBe("ai_motion");
    expect(sceneFormatOf({ format: "broll" })).toBe("broll");
  });
});

describe("isHebrewLanguage", () => {
  it.each(["he", "HE", "he-IL", "iw", "Hebrew", "עברית"])("%s is Hebrew", (value) => expect(isHebrewLanguage(value)).toBe(true));
  it.each(["en", "hu", "", undefined])("%s is not Hebrew", (value) => expect(isHebrewLanguage(value)).toBe(false));
});

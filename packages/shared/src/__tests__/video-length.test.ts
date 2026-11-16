import { describe, expect, it } from "vitest";
import { clampVideoSeconds, countSpokenWords, MAX_VIDEO_SECONDS, spokenWordBudget } from "../video-length.js";

describe("video length cap", () => {
  it("never plans past a minute", () => {
    expect(clampVideoSeconds(480)).toBe(MAX_VIDEO_SECONDS);
    expect(clampVideoSeconds(45)).toBe(45);
    expect(clampVideoSeconds(0)).toBe(MAX_VIDEO_SECONDS);
    expect(clampVideoSeconds(undefined)).toBe(MAX_VIDEO_SECONDS);
  });

  it("budgets spoken words for the capped length", () => {
    expect(spokenWordBudget(600)).toBe(spokenWordBudget(60));
    expect(spokenWordBudget(60)).toBe(132);
  });

  it("counts narration and dialogue the voice stage speaks", () => {
    const scenes = [
      { narration: "one two three", dialogue: [{ characterName: "A", line: "four five" }] },
      { narration: undefined, dialogue: [{ characterName: "B", line: "six" }] },
    ];
    expect(countSpokenWords({ scenes } as never)).toBe(6);
  });
});

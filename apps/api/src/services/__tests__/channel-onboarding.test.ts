import { describe, expect, it } from "vitest";
import { keywordNameSuggestions } from "../channel-onboarding.js";

describe("keywordNameSuggestions", () => {
  const prompt = "An English YouTube channel for kids aged 4-7 about two funny animals exploring science and space.";

  it("returns five distinct names built from the idea's distinctive words", () => {
    const names = keywordNameSuggestions(prompt).map((s) => s.name);
    expect(names).toHaveLength(5);
    expect(new Set(names.map((n) => n.toLowerCase())).size).toBe(5);
    expect(names.join(" ")).toMatch(/Animals|Science|Space|Exploring/);
    expect(names.join(" ")).not.toMatch(/Channel|Youtube|English/);
  });

  it("never repeats excluded names", () => {
    const first = keywordNameSuggestions(prompt).map((s) => s.name);
    const next = keywordNameSuggestions(prompt, first).map((s) => s.name);
    expect(next.some((n) => first.includes(n))).toBe(false);
  });

  it("handles ideas written in Hebrew", () => {
    const suggestions = keywordNameSuggestions("ערוץ בישול לאבות עסוקים עם מתכונים מהירים");
    expect(suggestions.length).toBeGreaterThan(0);
    expect(suggestions.every((s) => s.name.length >= 2 && s.name.length <= 40)).toBe(true);
  });
});

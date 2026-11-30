import { describe, expect, it } from "vitest";
import { z } from "zod";
import { describeSchema } from "../describe-schema.js";

describe("describeSchema", () => {
  it("renders fields, optionality, enums, bounds and descriptions", () => {
    const schema = z.object({
      title: z.string().min(3).max(80).describe("video title"),
      tags: z.array(z.string()).min(2).default([]),
      tone: z.enum(["calm", "hype"]),
      score: z.number().int().min(0).max(10),
      url: z.string().url().optional(),
      note: z.string().nullable(),
      kind: z.literal("SHORT"),
      parts: z.array(z.object({ text: z.string(), seconds: z.number().positive() })).max(5),
      extra: z.record(z.string(), z.number()),
      slug: z.string().transform((s) => s.toLowerCase()),
    });
    const text = describeSchema(schema);
    expect(text).toContain("title: string /* min 3 chars, max 80 chars */ /* video title */;");
    expect(text).toContain("tags?: Array<string> /* at least 2 items */;");
    expect(text).toContain('tone: "calm" | "hype";');
    expect(text).toContain("score: number /* integer, >= 0, <= 10 */;");
    expect(text).toContain("url?: string /* URL */;");
    expect(text).toContain("note: string | null;");
    expect(text).toContain('kind: "SHORT";');
    expect(text).toContain("seconds: number /* > 0 */;");
    expect(text).toContain("/* at most 5 items */");
    expect(text).toContain("extra: Record<string, number>;");
    expect(text).toContain("slug: string;");
  });
});

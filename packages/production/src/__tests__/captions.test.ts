import { describe, expect, it } from "vitest";
import { buildCaptionSrt, captionChunks, readingSeconds, toSrtTimestamp } from "../captions.js";
import { buildFinalizeCommand } from "../command-builders.js";
import { sceneDurationSeconds } from "../composer.js";

describe("captionChunks", () => {
  it("splits into even chunks of at most six words", () => {
    expect(captionChunks("one two three four five six seven")).toEqual(["one two three four", "five six seven"]);
    expect(captionChunks("  ")).toEqual([]);
  });
});

describe("buildCaptionSrt", () => {
  it("keeps one block per scene for the soft track", () => {
    const srt = buildCaptionSrt([{ text: "Hello there", durationSeconds: 3 }, { text: "", durationSeconds: 2 }, { text: "Bye", durationSeconds: 2 }])!;
    expect(srt).toBe("1\n00:00:00,000 --> 00:00:02,800\nHello there\n\n2\n00:00:05,000 --> 00:00:06,800\nBye\n");
  });

  it("spreads short chunks across the scene for burned captions", () => {
    const srt = buildCaptionSrt([{ text: "שלום לכולם וברוכים הבאים לערוץ החדש שלנו היום", durationSeconds: 4 }], { chunked: true })!;
    const blocks = srt.trim().split("\n\n");
    expect(blocks).toHaveLength(2);
    expect(blocks[0]).toContain("00:00:00,000 --> ");
    expect(blocks[1]).toContain(" --> 00:00:03,800");
  });

  it("returns undefined with nothing to say", () => {
    expect(buildCaptionSrt([{ text: "", durationSeconds: 3 }])).toBeUndefined();
  });

  it("rounds timestamps without overflowing the milliseconds", () => {
    expect(toSrtTimestamp(1.9996)).toBe("00:00:02,000");
  });
});

describe("captions-only timing", () => {
  it("holds a voiceless scene long enough to read it", () => {
    expect(readingSeconds("one two three four five six seven eight nine ten")).toBeGreaterThan(4);
    expect(sceneDurationSeconds({ storageKey: "a", mimeType: "image/png", holdSeconds: 4.5 })).toBe(4.5);
    expect(sceneDurationSeconds({ storageKey: "a", mimeType: "image/png" })).toBe(3);
  });
});

describe("buildFinalizeCommand", () => {
  it("burns subtitles into the picture, with or without a logo", () => {
    const withLogo = buildFinalizeCommand({ videoPath: "in.mp4", srtPath: "subs.srt", burnSubtitles: true, logoPath: "logo.png", outputPath: "out.mp4" }).join(" ");
    expect(withLogo).toContain("[0:v]subtitles=subs.srt");
    expect(withLogo).toContain("overlay=W-w-24:H-h-24[v]");
    expect(withLogo).not.toContain("mov_text");

    const plain = buildFinalizeCommand({ videoPath: "in.mp4", srtPath: "subs.srt", burnSubtitles: true, outputPath: "out.mp4" });
    expect(plain.join(" ")).toContain("[0:v]subtitles=subs.srt");
    expect(plain).toContain("libx264");
  });

  it("keeps a soft track by default", () => {
    const args = buildFinalizeCommand({ videoPath: "in.mp4", srtPath: "/tmp/subs.srt", outputPath: "out.mp4" });
    expect(args).toContain("mov_text");
    expect(args.join(" ")).not.toContain("subtitles=");
  });
});

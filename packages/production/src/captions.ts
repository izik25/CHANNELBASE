/**
 * Captions for the final video. Soft subtitle tracks get one block per scene; burned-in
 * captions are short chunks (a few words each, like short-form video captions) spread across
 * the scene in proportion to their length, so they roughly follow the voice.
 */

/** Words per caption on screen at once. */
const MAX_CAPTION_WORDS = 6;
/** Reading pace for captions-only scenes, slower than speech so the viewer can keep up. */
const READING_WORDS_PER_SECOND = 2.3;
const READING_LEAD_SECONDS = 0.6;
const MIN_READING_SECONDS = 2;

/** How long a captions-only scene stays up so its text can be read. */
export function readingSeconds(text: string): number {
  const words = text.split(/\s+/).filter(Boolean).length;
  return Math.max(MIN_READING_SECONDS, Math.round((words / READING_WORDS_PER_SECOND + READING_LEAD_SECONDS) * 10) / 10);
}

/** Splits text into evenly sized chunks of at most MAX_CAPTION_WORDS words (no lone last word). */
export function captionChunks(text: string, maxWords = MAX_CAPTION_WORDS): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const count = Math.ceil(words.length / maxWords);
  const size = Math.ceil(words.length / count);
  const chunks: string[] = [];
  for (let i = 0; i < words.length; i += size) chunks.push(words.slice(i, i + size).join(" "));
  return chunks;
}

export function toSrtTimestamp(totalSeconds: number): string {
  const totalMs = Math.max(0, Math.round(totalSeconds * 1000));
  const h = Math.floor(totalMs / 3_600_000);
  const m = Math.floor((totalMs % 3_600_000) / 60_000);
  const s = Math.floor((totalMs % 60_000) / 1000);
  const ms = totalMs % 1000;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")},${String(ms).padStart(3, "0")}`;
}

export interface CaptionScene {
  /** What's said (or shown) in the scene. */
  text: string;
  /** The scene's length in the final cut. */
  durationSeconds: number;
}

/** An SRT for the whole video: per-scene blocks, or short chunks when `chunked` (burned-in captions). */
export function buildCaptionSrt(scenes: CaptionScene[], options: { chunked?: boolean } = {}): string | undefined {
  const blocks: Array<{ from: number; to: number; text: string }> = [];
  let cursor = 0;
  for (const scene of scenes) {
    const start = cursor;
    cursor += scene.durationSeconds;
    const text = scene.text.trim();
    if (!text) continue;
    const end = Math.max(start + 0.5, cursor - 0.2);
    if (!options.chunked) {
      blocks.push({ from: start, to: end, text });
      continue;
    }
    const chunks = captionChunks(text);
    const totalChars = chunks.reduce((sum, c) => sum + c.length, 0);
    let at = start;
    chunks.forEach((chunk, i) => {
      const until = i === chunks.length - 1 ? end : at + ((end - start) * chunk.length) / totalChars;
      blocks.push({ from: at, to: until, text: chunk });
      at = until;
    });
  }
  if (!blocks.length) return undefined;
  return blocks.map((b, i) => `${i + 1}\n${toSrtTimestamp(b.from)} --> ${toSrtTimestamp(b.to)}\n${b.text}\n`).join("\n");
}

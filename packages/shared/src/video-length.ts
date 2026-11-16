import type { EpisodeScript } from "./script.js";

/** Every produced video is at most one minute long (product rule, 2026-11-15). */
export const MAX_VIDEO_SECONDS = 60;

/**
 * Spoken words per second the script budget assumes — a natural narration pace across
 * English, Hebrew and other languages the TTS speaks. Kept a little conservative so the
 * real narration lands under the cap rather than over it.
 */
export const SPOKEN_WORDS_PER_SECOND = 2.2;

export function clampVideoSeconds(seconds: number | null | undefined): number {
  if (!seconds || !Number.isFinite(seconds) || seconds <= 0) return MAX_VIDEO_SECONDS;
  return Math.min(MAX_VIDEO_SECONDS, Math.round(seconds));
}

/** How many words may be spoken (narration + dialogue) to fit `seconds`. */
export function spokenWordBudget(seconds: number): number {
  return Math.floor(clampVideoSeconds(seconds) * SPOKEN_WORDS_PER_SECOND);
}

/** Words the voice stage will actually speak: each scene's narration plus its dialogue lines. */
export function countSpokenWords(script: Pick<EpisodeScript, "scenes">): number {
  const text = script.scenes.flatMap((s) => [s.narration ?? "", ...s.dialogue.map((d) => d.line)]).join(" ");
  return text.split(/\s+/).filter(Boolean).length;
}

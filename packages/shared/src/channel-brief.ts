import { z } from "zod";
import { formatShowsPresenter, productionStyleSchema, type ProductionStyle } from "./scene-format.js";

/**
 * The creator's answers from the new-channel interview: the short chat that runs after they
 * describe their idea and before anything is built. A few answers are standard choices that steer
 * production directly (who is on screen, standalone vs. a continuing story, narration vs.
 * captions, whose voice); the rest are free questions and answers the Channel Brain reads
 * when it builds the channel.
 */

/** Who appears in the videos. */
export const ON_SCREEN_CHOICES = ["creator", "faceless", "animated"] as const;
/** Each video on its own, or one continuing story told episode after episode. */
export const STORY_FORMATS = ["standalone", "series"] as const;
/** What the viewer hears and reads. Captions are burned into the picture. */
export const AUDIO_MODES = ["voice_and_captions", "voice_only", "captions_only"] as const;
/** The narrator: one voice for the whole channel. */
export const NARRATOR_VOICES = ["woman", "man", "girl", "boy"] as const;

export type OnScreenChoice = (typeof ON_SCREEN_CHOICES)[number];
export type StoryFormat = (typeof STORY_FORMATS)[number];
export type AudioMode = (typeof AUDIO_MODES)[number];
export type NarratorVoice = (typeof NARRATOR_VOICES)[number];

/** The standard interview questions, in the order they're asked. */
export const BRIEF_SLOTS = ["onScreen", "structure", "audio", "voice"] as const;
export type BriefSlot = (typeof BRIEF_SLOTS)[number];

export const BRIEF_SLOT_CHOICES = {
  onScreen: ON_SCREEN_CHOICES,
  structure: STORY_FORMATS,
  audio: AUDIO_MODES,
  voice: NARRATOR_VOICES,
} as const satisfies Record<BriefSlot, readonly string[]>;

export const briefSlotsSchema = z.object({
  onScreen: z.enum(ON_SCREEN_CHOICES).optional(),
  structure: z.enum(STORY_FORMATS).optional(),
  audio: z.enum(AUDIO_MODES).optional(),
  voice: z.enum(NARRATOR_VOICES).optional(),
});
export type BriefSlots = z.infer<typeof briefSlotsSchema>;

export const briefAnswerSchema = z.object({
  question: z.string().trim().min(1).max(400),
  answer: z.string().trim().min(1).max(600),
});
export type BriefAnswer = z.infer<typeof briefAnswerSchema>;

export const MAX_BRIEF_ANSWERS = 20;

export const channelBriefSchema = briefSlotsSchema.extend({
  /** Every question the creator answered, in order, as they saw it. */
  answers: z.array(briefAnswerSchema).max(MAX_BRIEF_ANSWERS).default([]),
  /** The plan the creator confirmed at the end of the interview, in their language. */
  summary: z.string().trim().max(2000).optional(),
});
export type ChannelBrief = z.infer<typeof channelBriefSchema>;

/** A stored brief, or null when the channel has none (built before the interview, or a malformed row). */
export function parseChannelBrief(value: unknown): ChannelBrief | null {
  if (value === null || value === undefined) return null;
  const parsed = channelBriefSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

/**
 * Which standard questions still need asking: not answered by the idea itself, and only the
 * ones that apply (no narrator voice for a captions-only channel).
 */
export function openBriefSlots(slots: BriefSlots, asked: readonly BriefSlot[] = []): BriefSlot[] {
  return BRIEF_SLOTS.filter((slot) => {
    if (slots[slot] !== undefined || asked.includes(slot)) return false;
    if (slot === "voice" && slots.audio === "captions_only") return false;
    return true;
  });
}

/**
 * The narrator voices that fit the other answers. A creator on camera speaks in their own
 * voice, and the studio never films children as creators, so a child voice only goes with
 * faceless or animated videos.
 */
export function voiceChoicesFor(slots: BriefSlots): NarratorVoice[] {
  return slots.onScreen === "creator" ? ["woman", "man"] : [...NARRATOR_VOICES];
}

const ON_SCREEN_TEXT: Record<OnScreenChoice, string> = {
  creator: "a real creator talking to the phone camera (UGC style)",
  faceless: "faceless: no person on camera, only visuals of the subject and on-screen text",
  animated: "animated / illustrated characters, no real person on camera",
};
const STRUCTURE_TEXT: Record<StoryFormat, string> = {
  standalone: "every video stands on its own",
  series: "one continuing story: each video is the next chapter and picks up where the last one ended",
};
const AUDIO_TEXT: Record<AudioMode, string> = {
  voice_and_captions: "narration plus captions on screen",
  voice_only: "narration only, no captions on screen",
  captions_only: "captions only, no voice at all (music under on-screen text)",
};
const VOICE_TEXT: Record<NarratorVoice, string> = {
  woman: "a woman",
  man: "a man",
  girl: "a young girl",
  boy: "a young boy",
};

/** The brief as binding instructions for the Channel Brain (always English, like the rest of the prompt). */
export function briefForPrompt(brief: ChannelBrief): string {
  const lines = [
    brief.onScreen && `- On screen: ${ON_SCREEN_TEXT[brief.onScreen]}.`,
    brief.structure && `- Structure: ${STRUCTURE_TEXT[brief.structure]}.`,
    brief.audio && `- Audio: ${AUDIO_TEXT[brief.audio]}.`,
    brief.voice && brief.audio !== "captions_only" && `- Narrator voice: ${VOICE_TEXT[brief.voice]}.`,
  ].filter(Boolean);
  const answers = brief.answers.map((a) => `Q: ${a.question}\nA: ${a.answer}`);
  return [
    lines.length ? `The creator's choices:\n${lines.join("\n")}` : "",
    answers.length ? `The creator's interview, in their own words:\n${answers.join("\n\n")}` : "",
    brief.summary ? `The plan the creator confirmed:\n${brief.summary}` : "",
  ]
    .filter(Boolean)
    .join("\n\n");
}

/** Spec fields the brief owns. Kept structural so this module doesn't depend on channel-spec. */
interface BriefTarget {
  contentStrategy: { storyFormat?: StoryFormat };
  voiceStyle: { audioMode?: AudioMode; narratorVoice?: NarratorVoice };
  productionStyle?: unknown;
}

/**
 * Pins the creator's choices onto a freshly generated spec, whatever the model wrote. With no
 * brief the brief-owned fields are cleared, so a channel without an interview keeps today's
 * defaults rather than whatever the model guessed.
 */
export function applyBriefToSpec<T extends BriefTarget>(spec: T, brief: ChannelBrief | null): T {
  const audio = brief?.audio;
  const voice = audio === "captions_only" ? undefined : brief?.voice;
  const out: T = {
    ...spec,
    contentStrategy: { ...spec.contentStrategy, storyFormat: brief?.structure },
    voiceStyle: { ...spec.voiceStyle, audioMode: audio, narratorVoice: voice },
  };
  if (!brief) return out;

  const parsed = productionStyleSchema.safeParse(spec.productionStyle);
  if (!parsed.success) return out;
  const style: ProductionStyle = { ...parsed.data };

  // Nobody on camera: faceless or animated videos, or a child narrating (never filmed).
  const noCreator = brief.onScreen === "faceless" || brief.onScreen === "animated" || voice === "girl" || voice === "boy";
  let formats = style.formats.filter((f) => {
    if (noCreator && formatShowsPresenter(f)) return false;
    // A creator talking to camera without a voice makes no sense; a split screen reaction still works.
    if (audio === "captions_only" && f === "talking_head") return false;
    return true;
  });
  if (!formats.length) formats = ["broll", "ai_motion"];
  style.formats = formats;
  if (noCreator) delete style.presenter;
  else if (style.presenter && (voice === "woman" || voice === "man")) {
    style.presenter = { ...style.presenter, gender: voice === "woman" ? "female" : "male" };
  }
  return { ...out, productionStyle: style };
}

/** Captions burned into the picture: the creator asked for them, or there's no voice to carry the video. */
export function burnsCaptions(spec: { voiceStyle?: { audioMode?: AudioMode } }): boolean {
  const mode = spec.voiceStyle?.audioMode;
  return mode === "voice_and_captions" || mode === "captions_only";
}

/** Whether videos are voiced at all. Channels without a choice (built before the interview) are. */
export function speaksAloud(spec: { voiceStyle?: { audioMode?: AudioMode } }): boolean {
  return spec.voiceStyle?.audioMode !== "captions_only";
}

/** Whether the channel tells one continuing story. */
export function isSerialized(spec: { contentStrategy?: { storyFormat?: StoryFormat } }): boolean {
  return spec.contentStrategy?.storyFormat === "series";
}

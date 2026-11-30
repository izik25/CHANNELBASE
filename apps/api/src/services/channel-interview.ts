import { z } from "zod";
import { createLogger } from "@channelbase/logger";
import {
  AUDIO_MODES,
  BRIEF_SLOTS,
  NARRATOR_VOICES,
  ON_SCREEN_CHOICES,
  STORY_FORMATS,
  type BriefAnswer,
  type BriefSlots,
} from "@channelbase/shared";
import { providerRouter } from "../lib/providers.js";

/**
 * The new-channel interview: a short chat between describing the idea and building the channel,
 * so the studio knows exactly what to make. The web app asks the standard questions itself (who's
 * on screen, standalone vs. a continuing story, narration vs. captions, the narrator's voice) and
 * skips any the idea already answers. This service supplies the parts that need a model: what the
 * idea already answers, the extra questions that matter for this particular idea, and a summary of
 * the plan at the end, with one follow-up question if something essential is still unclear.
 *
 * Nothing is stored here; the web app keeps the conversation and saves the final brief on the
 * channel. If the model fails, the interview carries on with the standard questions alone.
 */

const log = createLogger("api:channel-interview");

/** Extra questions written for the idea, on top of the standard ones. */
export const MAX_CUSTOM_QUESTIONS = 3;
/** Clarifying questions the model may add once it has the answers. */
export const MAX_FOLLOW_UPS = 2;

export const INTERVIEW_LOCALES = ["en", "he", "ru", "ar", "fr"] as const;
export type InterviewLocale = (typeof INTERVIEW_LOCALES)[number];
const LANGUAGE_NAME: Record<InterviewLocale, string> = { en: "English", he: "Hebrew", ru: "Russian", ar: "Arabic", fr: "French" };

const questionSchema = z.object({
  question: z.string().trim().min(3).max(300),
  options: z.array(z.string().trim().min(1).max(80)).min(2).max(5),
  multiSelect: z.boolean(),
});
export type InterviewQuestion = z.infer<typeof questionSchema>;

/** The model reports a standard choice only when the creator clearly made it; otherwise null. */
const inferredSchema = z.object({
  onScreen: z.enum(ON_SCREEN_CHOICES).nullable(),
  structure: z.enum(STORY_FORMATS).nullable(),
  audio: z.enum(AUDIO_MODES).nullable(),
  voice: z.enum(NARRATOR_VOICES).nullable(),
});

const startSchema = z.object({
  inferred: inferredSchema,
  questions: z.array(questionSchema).max(MAX_CUSTOM_QUESTIONS),
});

const nextSchema = z.object({
  inferred: inferredSchema,
  followUp: questionSchema.nullable(),
  summary: z.string().trim().min(10).max(1500),
});

const SYSTEM_PROMPT = `You are the producer at a studio that builds and runs YouTube channels of short videos (up to one
minute each) for creators. Before the studio builds a channel you interview the creator, the way a good producer
would: a few sharp, friendly questions whose answers really change what videos get made. You never mention AI,
models or prompts.

The studio's standard questions, asked separately (never repeat them, and never ask about the channel's name, logo,
posting frequency, video length, budget or platform):
- onScreen: "creator" (a real person talking to the phone camera, UGC style), "faceless" (no person, only visuals
  of the subject and text) or "animated" (animated/illustrated characters)
- structure: "standalone" (every video stands on its own) or "series" (one continuing story, chapter after chapter)
- audio: "voice_and_captions", "voice_only" or "captions_only" (no voice at all)
- voice (the narrator): "woman", "man", "girl" or "boy"

What the studio can't do, so never offer or promise it: more than one voice in a channel (one narrator voice reads
everything, including characters' lines), videos longer than one minute, filming real children on camera, or using
the creator's own face, voice or footage. If the creator asks for one of these, say briefly in the summary what you'll
do instead.`;

const STANDARD_TEXT: Record<keyof BriefSlots, string> = {
  onScreen: "who's on screen",
  structure: "standalone or a continuing story",
  audio: "narration / captions",
  voice: "the narrator's voice",
};

function inferenceRules(): string {
  return `In "inferred", fill a standard choice ONLY if the creator clearly stated it (in the idea or in an answer);
otherwise null. Never guess.`;
}

function describeSlots(slots: BriefSlots): string {
  const chosen = BRIEF_SLOTS.filter((s) => slots[s]).map((s) => `${STANDARD_TEXT[s]} = ${slots[s]}`);
  return chosen.length ? chosen.join("; ") : "none yet";
}

function transcript(answers: BriefAnswer[]): string {
  return answers.length ? answers.map((a) => `Q: ${a.question}\nA: ${a.answer}`).join("\n\n") : "(no answers yet)";
}

function isMockLLM(provider: string): boolean {
  return providerRouter.listProviders("llm").find((p) => p.name === provider)?.isMock ?? true;
}

function cleanInferred(inferred: z.infer<typeof inferredSchema>): BriefSlots {
  const out: BriefSlots = {};
  for (const slot of BRIEF_SLOTS) {
    const value = inferred[slot];
    if (value) (out as Record<string, string>)[slot] = value;
  }
  return out;
}

export interface InterviewStart {
  /** Standard choices the idea already makes, so the app doesn't ask them. */
  inferred: BriefSlots;
  /** Extra questions for this idea, in the creator's language. */
  questions: InterviewQuestion[];
}

export async function startInterview(prompt: string, locale: InterviewLocale): Promise<InterviewStart> {
  const language = LANGUAGE_NAME[locale];
  try {
    const routed = await providerRouter.generateStructured({
      systemPrompt: SYSTEM_PROMPT,
      prompt: `The creator's channel idea:\n"""${prompt}"""

${inferenceRules()}

Then write 0-${MAX_CUSTOM_QUESTIONS} extra questions that matter for THIS idea: things the idea leaves open whose answers
would change the videos (e.g. a cooking channel: which cuisine or diet; a kids' story channel: the children's age and the
values the stories teach; a product channel: what exactly is sold and to whom; a story channel: the genre and the hero).
Skip anything the idea already answers; if it's already clear, return no extra questions. Each question is short and
friendly, written in ${language}, with 2-5 short concrete answer options in ${language} (the creator can always type their
own). multiSelect is true only when several options can apply together.`,
      schema: startSchema,
      maxTokens: 1500,
      temperature: 0.5,
    });
    // The offline mock fills fields from seed words; its "questions" would be nonsense.
    if (isMockLLM(routed.provider)) return { inferred: {}, questions: [] };
    return { inferred: cleanInferred(routed.result.inferred), questions: routed.result.questions };
  } catch (err) {
    log.warn({ err }, "interview start failed; continuing with the standard questions");
    return { inferred: {}, questions: [] };
  }
}

export interface InterviewNext {
  /** Standard choices the creator made in their own words (typed answers). */
  inferred: BriefSlots;
  /** One more question when something essential is still unclear; null when ready. */
  followUp: InterviewQuestion | null;
  /** What the studio will build, in the creator's language; null when no summary could be written. */
  summary: string | null;
}

export async function continueInterview(params: {
  prompt: string;
  locale: InterviewLocale;
  slots: BriefSlots;
  answers: BriefAnswer[];
  followUpsAsked: number;
}): Promise<InterviewNext> {
  const { prompt, locale, slots, answers, followUpsAsked } = params;
  const language = LANGUAGE_NAME[locale];
  const mayAsk = followUpsAsked < MAX_FOLLOW_UPS;
  try {
    const routed = await providerRouter.generateStructured({
      systemPrompt: SYSTEM_PROMPT,
      prompt: `The creator's channel idea:\n"""${prompt}"""

Standard choices made so far: ${describeSlots(slots)}.

The interview so far, in order (later answers override earlier ones):
${transcript(answers)}

${inferenceRules()} Only fill one that isn't already chosen above, from what the creator typed in their own words.

${
  mayAsk
    ? `If something essential for making the videos is still unclear or contradictory, set followUp to ONE short question in
${language} with 2-5 short answer options in ${language}. Don't ask for details the studio can sensibly decide itself.
Otherwise set followUp to null.`
    : "Set followUp to null: the interview is over."
}

Always write "summary": the plan you'll build, in ${language}, addressed to the creator ("I'll build..."): 3-6 short
lines covering what the channel is about and for whom, who's on screen, standalone videos or a continuing story,
narration and/or captions and whose voice, and the style and topics of the first videos. Concrete, no hype, no
markdown headings; simple "- " bullet lines are fine.`,
      schema: nextSchema,
      maxTokens: 1500,
      temperature: 0.4,
    });
    if (isMockLLM(routed.provider)) return { inferred: {}, followUp: null, summary: null };
    return { inferred: cleanInferred(routed.result.inferred), followUp: mayAsk ? routed.result.followUp : null, summary: routed.result.summary };
  } catch (err) {
    log.warn({ err }, "interview summary failed; the app shows the answers instead");
    return { inferred: {}, followUp: null, summary: null };
  }
}

import { ElevenLabsClient } from "@elevenlabs/elevenlabs-js";
import { createLogger } from "@channelbase/logger";
import type { GenerationResult } from "@channelbase/shared";
import type { GenerateSpeechRequest, StorageProvider, VoiceProfile, VoiceProvider } from "../interfaces.js";

const log = createLogger("provider:voice:elevenlabs");

/** Fallback pace when the response carries no timing. */
const WORDS_PER_SECOND = 2.5;

type NarratorKind = "woman" | "man" | "girl" | "boy";

/**
 * Built-in voices from ElevenLabs' default set (available to every account). Child voices
 * have no default: they come from the account's voice library via ELEVENLABS_VOICE_GIRL/BOY,
 * and without one the request goes to the next provider.
 */
export const ELEVENLABS_DEFAULT_VOICES: Partial<Record<NarratorKind, string>> = {
  // Jessica: young American woman, expressive and conversational.
  woman: "cgSgspJ2msm6clMCkdW9",
  // Chris: American man, casual and natural.
  man: "iP95p4xoKVk53GoZ742B",
};

export interface ElevenLabsOptions {
  model: string;
  /** Languages this provider voices (ISO 639-1); null = every language. */
  languages: string[] | null;
  /** Voice ids per narrator, overriding the defaults. */
  voices: Partial<Record<NarratorKind, string | undefined>>;
}

/**
 * ElevenLabs text to speech. The audio comes with per-character timing, so the clip's exact
 * length is known: assembly times each scene and its captions to the narration.
 */
export class ElevenLabsVoiceProvider implements VoiceProvider {
  readonly name = "elevenlabs";
  readonly isMock = false;
  private readonly client: ElevenLabsClient;
  private readonly options: ElevenLabsOptions;

  constructor(
    apiKey: string,
    private readonly storage: StorageProvider,
    options: Partial<ElevenLabsOptions> = {},
  ) {
    if (!apiKey) throw new Error("ElevenLabsVoiceProvider requires an API key. Set ELEVENLABS_API_KEY.");
    this.client = new ElevenLabsClient({ apiKey });
    this.options = { model: options.model ?? "eleven_multilingual_v2", languages: options.languages === undefined ? ["en"] : options.languages, voices: options.voices ?? {} };
  }

  /** The voice for this request's narrator, or undefined when none is configured (e.g. a child without a library voice). */
  voiceFor(request: Pick<GenerateSpeechRequest, "narrator">): string | undefined {
    const narrator = request.narrator ?? { gender: "female", age: "adult" };
    const kind: NarratorKind = narrator.age === "child" ? (narrator.gender === "male" ? "boy" : "girl") : narrator.gender === "male" ? "man" : "woman";
    return this.options.voices[kind] || ELEVENLABS_DEFAULT_VOICES[kind];
  }

  supports(request: GenerateSpeechRequest): boolean {
    const language = (request.language ?? "en").toLowerCase().split("-")[0]!;
    if (this.options.languages && !this.options.languages.includes(language)) return false;
    return this.voiceFor(request) !== undefined;
  }

  async generateSpeech(request: GenerateSpeechRequest): Promise<GenerationResult> {
    const voiceId = this.voiceFor(request);
    if (!voiceId) throw new Error("No ElevenLabs voice is configured for this narrator.");
    // A creator talking to camera is livelier than a voice-over.
    const creator = request.delivery === "creator";
    const response = await this.client.textToSpeech.convertWithTimestamps(voiceId, {
      text: request.text,
      modelId: this.options.model,
      outputFormat: "mp3_44100_128",
      voiceSettings: { stability: creator ? 0.35 : 0.5, similarityBoost: 0.75, style: creator ? 0.35 : 0.15, useSpeakerBoost: true },
    });
    const buffer = Buffer.from(response.audioBase64, "base64");
    const ends = response.alignment?.characterEndTimesSeconds ?? [];
    const spoken = ends.length ? ends[ends.length - 1]! : undefined;
    const wordCount = request.text.trim().split(/\s+/).filter(Boolean).length;
    const durationSeconds = spoken ? Math.round(spoken * 100) / 100 : Math.max(1, Math.round(wordCount / WORDS_PER_SECOND));

    const key = `elevenlabs/voice/${request.idempotencyKey.replace(/[^a-zA-Z0-9._-]/g, "-")}.mp3`;
    const { url } = await this.storage.upload({ key, body: buffer, contentType: "audio/mpeg" });
    log.info({ key, durationSeconds, voiceId, model: this.options.model }, "generated speech via ElevenLabs");
    return {
      status: "READY",
      storageKey: key,
      url,
      durationSeconds,
      mimeType: "audio/mpeg",
      costUsd: 0,
      metadata: { voiceId, model: this.options.model, text: request.text },
    };
  }

  async listVoices(): Promise<VoiceProfile[]> {
    const result = await this.client.voices.search({});
    return (result.voices ?? []).map((voice) => ({
      voiceId: voice.voiceId,
      name: voice.name ?? voice.voiceId,
      description: voice.labels?.description,
      gender: voice.labels?.gender,
      ageRange: voice.labels?.age,
      sampleUrl: voice.previewUrl ?? undefined,
    }));
  }
}

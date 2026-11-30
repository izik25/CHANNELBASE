import OpenAI from "openai";
import { createLogger } from "@channelbase/logger";
import { isHebrewLanguage, type GenerationResult } from "@channelbase/shared";
import type { GenerateSpeechRequest, StorageProvider, VoiceProfile, VoiceProvider } from "../interfaces.js";

const log = createLogger("provider:voice:openai");

const VOICES: VoiceProfile[] = [
  { voiceId: "nova", name: "Nova", description: "Bright, friendly narrator", gender: "female" },
  { voiceId: "shimmer", name: "Shimmer", description: "Soft and warm", gender: "female" },
  { voiceId: "coral", name: "Coral", description: "Upbeat and expressive", gender: "female" },
  { voiceId: "sage", name: "Sage", description: "Calm and clear", gender: "female" },
  { voiceId: "alloy", name: "Alloy", description: "Neutral and balanced", gender: "neutral" },
  { voiceId: "echo", name: "Echo", description: "Steady male narrator", gender: "male" },
  { voiceId: "onyx", name: "Onyx", description: "Deep and authoritative", gender: "male" },
  { voiceId: "fable", name: "Fable", description: "Storyteller", gender: "male" },
  { voiceId: "ash", name: "Ash", description: "Warm and conversational", gender: "male" },
  { voiceId: "ballad", name: "Ballad", description: "Gentle and melodic", gender: "male" },
];
const DEFAULT_VOICE = "nova";

/**
 * Real TTS adapter on OpenAI's /audio/speech (gpt-4o-mini-tts by default). Speaks the
 * text's own language, so Hebrew or Spanish channels get native narration.
 *
 * Asks for WAV so the clip's exact length can be read from the header — the assembly
 * step times each scene and its subtitles to the narration. Voice ids the pipeline
 * carries from elsewhere (e.g. an old default) fall back to a friendly narrator.
 */
export class OpenAIVoiceProvider implements VoiceProvider {
  readonly name = "openai-tts";
  readonly isMock = false;
  private readonly client: OpenAI;

  constructor(
    apiKey: string,
    private readonly storage: StorageProvider,
    private readonly model = "gpt-4o-mini-tts",
  ) {
    if (!apiKey) throw new Error("OpenAIVoiceProvider requires an API key. Set VOICE_API_KEY.");
    this.client = new OpenAI({ apiKey, timeout: 5 * 60 * 1000, maxRetries: 2 });
  }

  async generateSpeech(request: GenerateSpeechRequest): Promise<GenerationResult> {
    const voice = VOICES.some((v) => v.voiceId === request.voiceId) ? request.voiceId : DEFAULT_VOICE;
    const instructions = [
      request.voiceCharacter ? `Voice: ${request.voiceCharacter}.` : "",
      request.delivery === "creator"
        ? "Talk like a real content creator speaking to their phone camera: conversational, energetic, authentic and personal, natural rhythm with small pauses — never like a radio announcer or a commercial."
        : "Narrate like an engaging YouTube video host: clear, warm, natural pacing.",
      isHebrewLanguage(request.language)
        ? "Speak native, fluent Israeli Hebrew with a natural Israeli accent: correct Hebrew stress (usually on the last syllable), Israeli R, everyday Israeli intonation. Never an American or foreign accent. Read English loanwords the way Israelis say them."
        : "",
      request.emotion ? `Emotion for this line: ${request.emotion}.` : "",
    ]
      .filter(Boolean)
      .join(" ");

    const response = await this.client.audio.speech.create({
      model: this.model,
      voice,
      input: request.text,
      response_format: "wav",
      // Only the gpt-4o TTS models take speaking instructions; tts-1 rejects them.
      ...(this.model.startsWith("gpt-") ? { instructions } : {}),
    });
    const buffer = Buffer.from(await response.arrayBuffer());
    const durationSeconds = wavDurationSeconds(buffer) ?? estimateDuration(request.text);

    const key = `openai/voice/${safeKey(request.idempotencyKey)}.wav`;
    const { url } = await this.storage.upload({ key, body: buffer, contentType: "audio/wav" });
    log.info({ key, durationSeconds, voice }, "generated speech via OpenAI");

    return {
      status: "READY",
      storageKey: key,
      url,
      durationSeconds,
      mimeType: "audio/wav",
      costUsd: 0,
      metadata: { voice, model: this.model },
    };
  }

  async listVoices(): Promise<VoiceProfile[]> {
    return VOICES;
  }
}

export function safeKey(key: string): string {
  return key.replace(/[^a-zA-Z0-9._-]/g, "-");
}

/** Reads a PCM WAV's length from its fmt/data chunks; null if the buffer isn't a WAV it understands. */
export function wavDurationSeconds(buffer: Buffer): number | null {
  if (buffer.length < 44 || buffer.toString("ascii", 0, 4) !== "RIFF" || buffer.toString("ascii", 8, 12) !== "WAVE") return null;
  let byteRate = 0;
  let offset = 12;
  while (offset + 8 <= buffer.length) {
    const id = buffer.toString("ascii", offset, offset + 4);
    let size = buffer.readUInt32LE(offset + 4);
    if (id === "fmt ") byteRate = buffer.readUInt32LE(offset + 16);
    if (id === "data") {
      // Streamed WAVs leave the size as a 0xFFFFFFFF placeholder; the rest of the file is the data.
      if (size === 0 || size === 0xffffffff || offset + 8 + size > buffer.length) size = buffer.length - offset - 8;
      return byteRate > 0 ? Math.round((size / byteRate) * 100) / 100 : null;
    }
    offset += 8 + size + (size % 2);
  }
  return null;
}

function estimateDuration(text: string): number {
  return Math.max(1, Math.round(text.trim().split(/\s+/).filter(Boolean).length / 2.5));
}

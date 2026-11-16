import { createLogger } from "@channelbase/logger";
import type { GenerationResult } from "@channelbase/shared";
import type { GenerateMusicRequest, MusicProvider, StorageProvider } from "../interfaces.js";
import { fitNumber, fitOption, pickField, ReplicateClient } from "../util/replicate.js";
import { safeKey } from "../voice/openai.js";

const log = createLogger("provider:music:replicate");

/** Background beds longer than this are looped by the assembly step rather than generated. */
const MAX_TRACK_SECONDS = 30;

/**
 * Real background-music adapter on Replicate (MUSIC_MODEL, default "meta/musicgen").
 * Generates an instrumental bed up to 30s from the episode's style and mood; the
 * assembly step loops it under the whole episode at low volume.
 */
export class ReplicateMusicProvider implements MusicProvider {
  readonly name = "replicate-music";
  readonly isMock = false;
  private readonly client: ReplicateClient;

  constructor(
    apiToken: string,
    private readonly storage: StorageProvider,
    private readonly model: string = "meta/musicgen",
  ) {
    this.client = new ReplicateClient(apiToken, this.name);
  }

  async generateMusic(request: GenerateMusicRequest): Promise<GenerationResult> {
    const model = await this.client.getModel(this.model);
    const prompt = `Instrumental background music for a YouTube video, no vocals. Style: ${request.style}. Mood: ${request.moodDescription}. Loopable, steady, not distracting.`;
    const input: Record<string, unknown> = { prompt };

    const durationField = pickField(model, ["duration", "seconds_total", "duration_seconds"]);
    const seconds = Math.min(MAX_TRACK_SECONDS, Math.max(8, Math.round(request.durationSeconds)));
    if (durationField) input[durationField] = fitNumber(model.input[durationField], seconds);
    const format = fitOption(model.input.output_format, "mp3");
    if (format) input.output_format = format;
    const version = fitOption(model.input.model_version, "stereo-large");
    if (version) input.model_version = version;
    const normalization = fitOption(model.input.normalization_strategy, "loudness");
    if (normalization) input.normalization_strategy = normalization;

    const run = await this.client.run(model, input, 10 * 60 * 1000);
    const audioUrl = run.urls[0]!;
    const buffer = await this.client.download(audioUrl);
    const isWav = /\.wav(\?|$)/i.test(audioUrl);
    const key = `replicate/music/${safeKey(request.idempotencyKey)}.${isWav ? "wav" : "mp3"}`;
    const stored = await this.storage.upload({ key, body: buffer, contentType: isWav ? "audio/wav" : "audio/mpeg" });
    const durationSeconds = typeof input[durationField ?? ""] === "number" ? (input[durationField!] as number) : seconds;

    log.info({ key, model: this.model, predictionId: run.predictionId }, "generated music via Replicate");
    return {
      status: "READY",
      storageKey: stored.key,
      url: stored.url,
      durationSeconds,
      mimeType: isWav ? "audio/wav" : "audio/mpeg",
      costUsd: 0,
      metadata: { model: this.model, predictionId: run.predictionId },
    };
  }
}

import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { createLogger } from "@channelbase/logger";
import type { GenerationResult } from "@channelbase/shared";
import type { StorageProvider } from "@channelbase/providers";
import { FFmpegService } from "./ffmpeg-service.js";
import {
  buildConcatListCommand,
  buildFinalizeCommand,
  buildMusicBedCommand,
  buildPingPongCommand,
  buildSceneSegmentCommand,
  buildShortsCropCommand,
  buildSplitSegmentCommand,
  buildStillSegmentCommand,
  type StillMotion,
} from "./command-builders.js";

const log = createLogger("media-composer");

export interface ComposableAsset {
  storageKey: string;
  mimeType: string;
  durationSeconds?: number;
}

/**
 * One scene. The asset itself is its main visual: a video clip, or a still that assembly animates
 * (cheap UGC formats need no generated video). `layout` defaults from the asset: a video plays
 * as a clip, an image as a still.
 */
export interface SceneClip extends ComposableAsset {
  /** The scene's narration; the scene lasts as long as it (plus a short breath). */
  voice?: ComposableAsset;
  layout?: "clip" | "still" | "split";
  /** still: handheld drift (a creator on camera) or slow push-in (a shot of the subject). */
  motion?: StillMotion;
  /** split: the second panel (the main asset is the first). */
  second?: ComposableAsset;
  /** A scene without a voice (captions only) holds this long, so its captions can be read. */
  holdSeconds?: number;
}

export function sceneLayout(clip: SceneClip): "clip" | "still" | "split" {
  if (clip.layout) return clip.layout;
  return clip.mimeType.startsWith("image/") ? "still" : "clip";
}

export interface ComposeEpisodeParams {
  clips: SceneClip[];
  music?: ComposableAsset;
  subtitleSrt?: string;
  /** Draw the subtitles into the picture instead of a soft track. */
  burnSubtitles?: boolean;
  logo?: ComposableAsset;
  /** Hard cap on the final video's length; anything past it is cut with an audio fade. */
  maxDurationSeconds?: number;
  idempotencyKey: string;
}

export interface ComposeShortParams {
  sourceClip: ComposableAsset;
  startSeconds: number;
  endSeconds: number;
  idempotencyKey: string;
}

const REAL_VIDEO_MIME = "video/mp4";
const REAL_IMAGE_MIMES = new Set(["image/png", "image/jpeg", "image/webp"]);
const LOGO_MIMES = new Set(["image/png", "image/jpeg", "image/webp"]);
/** Pause after each scene's narration before the next scene starts. */
const NARRATION_TAIL_SECONDS = 0.4;
const MIN_SCENE_SECONDS = 2;

/** A still with no narration holds this long. */
const SILENT_STILL_SECONDS = 3;

/** How long a scene runs in the final cut: its narration plus a breath, else its reading time, else its clip. */
export function sceneDurationSeconds(clip: SceneClip): number {
  if (clip.voice?.durationSeconds) return Math.max(MIN_SCENE_SECONDS, clip.voice.durationSeconds + NARRATION_TAIL_SECONDS);
  if (clip.holdSeconds) return Math.max(MIN_SCENE_SECONDS, clip.holdSeconds);
  if (sceneLayout(clip) !== "clip") return SILENT_STILL_SECONDS;
  return Math.max(MIN_SCENE_SECONDS, clip.durationSeconds ?? 5);
}

export interface MediaComposerOptions {
  /**
   * Local development only: when ffmpeg is missing or inputs are mock placeholders, write
   * a JSON manifest instead of a video. Off in production, where that must be an error.
   */
  allowMockOutput?: boolean;
}

/**
 * Assembles final episode/Short videos from already-generated clip/audio
 * assets. If ffmpeg isn't installed, or any input is a mock placeholder
 * (not a real playable video/audio file — see packages/providers video/voice
 * mocks), composition falls back to writing a JSON manifest describing what
 * WOULD have been composed, so the pipeline can still reach a READY
 * FINAL_VIDEO asset end-to-end in a fully offline dev environment.
 */
export class MediaComposer {
  private readonly ffmpeg = new FFmpegService();

  constructor(
    private readonly storage: StorageProvider,
    private readonly options: MediaComposerOptions = {},
  ) {}

  private async cannotCompose(reason: string, params: ComposeEpisodeParams): Promise<GenerationResult> {
    if (this.options.allowMockOutput) return this.mockCompose(params);
    throw new Error(`Can't assemble the episode: ${reason}`);
  }

  async composeEpisode(params: ComposeEpisodeParams): Promise<GenerationResult> {
    if (!(await this.ffmpeg.isAvailable())) return this.cannotCompose("ffmpeg is not installed on the worker.", params);
    if (!this.allAssetsReal(params)) return this.cannotCompose("some scene clips or narration are placeholders, not real media.", params);

    const workDir = await fs.mkdtemp(path.join(os.tmpdir(), "channelbase-compose-"));
    try {
      // 1. One uniform segment per scene, timed to its narration.
      const segmentPaths: string[] = [];
      let totalSeconds = 0;
      for (const [i, clip] of params.clips.entries()) {
        const voicePath = clip.voice ? await this.downloadTo(clip.voice.storageKey, path.join(workDir, `voice-${i}${extensionFor(clip.voice.mimeType)}`)) : undefined;
        const duration = sceneDurationSeconds(clip);
        const segment = path.join(workDir, `segment-${i}.mp4`);
        const layout = sceneLayout(clip);

        if (layout === "split" && clip.second) {
          const firstPath = await this.downloadTo(clip.storageKey, path.join(workDir, `panel-${i}-a${extensionFor(clip.mimeType)}`));
          const secondPath = await this.downloadTo(clip.second.storageKey, path.join(workDir, `panel-${i}-b${extensionFor(clip.second.mimeType)}`));
          await this.ffmpeg.run(buildSplitSegmentCommand({ firstPath, secondPath, voicePath, durationSeconds: duration, outputPath: segment }));
        } else if (layout !== "clip") {
          const imagePath = await this.downloadTo(clip.storageKey, path.join(workDir, `still-${i}${extensionFor(clip.mimeType)}`));
          await this.ffmpeg.run(buildStillSegmentCommand({ imagePath, voicePath, durationSeconds: duration, motion: clip.motion ?? "push", outputPath: segment }));
        } else {
          const clipPath = await this.downloadTo(clip.storageKey, path.join(workDir, `clip-${i}.mp4`));
          const clipSeconds = (await this.ffmpeg.probeDuration(clipPath)) ?? clip.durationSeconds ?? 5;
          let source = clipPath;
          if (duration > clipSeconds + 0.5) {
            source = path.join(workDir, `pingpong-${i}.mp4`);
            await this.ffmpeg.run(buildPingPongCommand(clipPath, source));
          }
          await this.ffmpeg.run(buildSceneSegmentCommand({ clipPath: source, voicePath, durationSeconds: duration, outputPath: segment }));
        }
        segmentPaths.push(segment);
        totalSeconds += duration;
      }

      // 2. Join them.
      const listPath = path.join(workDir, "segments.txt");
      await fs.writeFile(listPath, segmentPaths.map((p) => `file '${p.replace(/\\/g, "/").replace(/'/g, "'\\''")}'`).join("\n"), "utf-8");
      let current = path.join(workDir, "concat.mp4");
      await this.ffmpeg.run(buildConcatListCommand(listPath, current));

      // 3. Music bed under the narration.
      if (params.music) {
        const musicPath = await this.downloadTo(params.music.storageKey, path.join(workDir, `music${extensionFor(params.music.mimeType)}`));
        const withMusic = path.join(workDir, "with-music.mp4");
        await this.ffmpeg.run(buildMusicBedCommand({ videoPath: current, musicPath, outputPath: withMusic }));
        current = withMusic;
      }

      // 4. Logo, subtitles, web-ready file.
      let srtPath: string | undefined;
      if (params.subtitleSrt) {
        srtPath = path.join(workDir, "subs.srt");
        await fs.writeFile(srtPath, params.subtitleSrt, "utf-8");
      }
      const logoPath = params.logo && LOGO_MIMES.has(params.logo.mimeType) ? await this.downloadTo(params.logo.storageKey, path.join(workDir, `logo${extensionFor(params.logo.mimeType)}`)) : undefined;

      const finalPath = path.join(workDir, "final.mp4");
      const overCap = params.maxDurationSeconds !== undefined && totalSeconds > params.maxDurationSeconds;
      if (overCap) log.warn({ totalSeconds, cap: params.maxDurationSeconds }, "episode runs past the length cap; trimming the end");
      // Burned subtitles are named relative to the work dir: the subtitles filter can't take a Windows path as-is.
      const burn = Boolean(srtPath && params.burnSubtitles);
      await this.ffmpeg.run(
        buildFinalizeCommand({ videoPath: current, srtPath: burn ? path.basename(srtPath!) : srtPath, burnSubtitles: burn, logoPath, outputPath: finalPath, maxSeconds: overCap ? params.maxDurationSeconds : undefined }),
        { cwd: workDir },
      );

      const buffer = await fs.readFile(finalPath);
      const key = `final/episodes/${params.idempotencyKey}.mp4`;
      const { url } = await this.storage.upload({ key, body: buffer, contentType: "video/mp4" });
      const durationSeconds = Math.round(((await this.ffmpeg.probeDuration(finalPath)) ?? totalSeconds) * 100) / 100;

      log.info({ key, durationSeconds, scenes: params.clips.length }, "composed real final video via ffmpeg");
      return { status: "READY", storageKey: key, url, durationSeconds, mimeType: "video/mp4", costUsd: 0, metadata: { composed: true } };
    } finally {
      await fs.rm(workDir, { recursive: true, force: true });
    }
  }

  async composeShort(params: ComposeShortParams): Promise<GenerationResult> {
    const canRunReal = (await this.ffmpeg.isAvailable()) && params.sourceClip.mimeType === REAL_VIDEO_MIME;
    if (!canRunReal) {
      return this.cannotCompose("ffmpeg is missing or the source isn't a real video.", { clips: [params.sourceClip], idempotencyKey: params.idempotencyKey });
    }

    const workDir = await fs.mkdtemp(path.join(os.tmpdir(), "channelbase-short-"));
    try {
      const sourcePath = await this.downloadTo(params.sourceClip.storageKey, path.join(workDir, "source.mp4"));
      const outPath = path.join(workDir, "short.mp4");
      await this.ffmpeg.run(buildShortsCropCommand(sourcePath, outPath));
      const buffer = await fs.readFile(outPath);
      const key = `final/shorts/${params.idempotencyKey}.mp4`;
      const { url } = await this.storage.upload({ key, body: buffer, contentType: "video/mp4" });
      return {
        status: "READY",
        storageKey: key,
        url,
        durationSeconds: params.endSeconds - params.startSeconds,
        width: 1080,
        height: 1920,
        mimeType: "video/mp4",
        costUsd: 0,
        metadata: { composed: true, short: true },
      };
    } finally {
      await fs.rm(workDir, { recursive: true, force: true });
    }
  }

  private allAssetsReal(params: ComposeEpisodeParams): boolean {
    const assets = [...params.clips, ...params.clips.map((c) => c.voice), ...params.clips.map((c) => c.second), params.music].filter((a): a is ComposableAsset => Boolean(a));
    const visualsReal = params.clips.every((c) => {
      const layout = sceneLayout(c);
      if (layout === "clip") return c.mimeType === REAL_VIDEO_MIME;
      const images = layout === "split" ? [c, c.second] : [c];
      return images.every((img) => Boolean(img) && REAL_IMAGE_MIMES.has(img!.mimeType));
    });
    return visualsReal && assets.every((a) => !a.mimeType.includes("mock") && !a.mimeType.includes("json"));
  }

  private async downloadTo(storageKey: string, localPath: string): Promise<string> {
    const buffer = await this.storage.get(storageKey);
    await fs.writeFile(localPath, buffer);
    return localPath;
  }

  private async mockCompose(params: ComposeEpisodeParams): Promise<GenerationResult> {
    const manifest = {
      mock: true,
      note: "ffmpeg unavailable or one or more inputs were mock placeholders — no real composition ran.",
      clips: params.clips.map((c) => ({ layout: sceneLayout(c), visual: c.storageKey, second: c.second?.storageKey })),
      narration: params.clips.map((c) => c.voice?.storageKey ?? null),
      music: params.music?.storageKey,
      hasSubtitles: Boolean(params.subtitleSrt),
      logo: params.logo?.storageKey,
    };
    const key = `final/mock/${params.idempotencyKey}.mock.json`;
    const buffer = Buffer.from(JSON.stringify(manifest, null, 2));
    const { url } = await this.storage.upload({ key, body: buffer, contentType: "application/json" });
    const durationSeconds = params.clips.reduce((sum, c) => sum + sceneDurationSeconds(c), 0);
    log.info({ key }, "composed mock final video (manifest only)");
    return {
      status: "READY",
      storageKey: key,
      url,
      durationSeconds,
      mimeType: "application/x-mock-composition+json",
      costUsd: 0,
      metadata: manifest,
    };
  }
}

function extensionFor(mimeType: string): string {
  if (mimeType.includes("wav")) return ".wav";
  if (mimeType.includes("mpeg") || mimeType.includes("mp3")) return ".mp3";
  if (mimeType.includes("png")) return ".png";
  if (mimeType.includes("jpeg")) return ".jpg";
  if (mimeType.includes("webp")) return ".webp";
  if (mimeType.includes("ogg")) return ".ogg";
  return ".bin";
}

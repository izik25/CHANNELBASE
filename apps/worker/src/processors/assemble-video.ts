import { prisma } from "@channelbase/database";
import { MediaComposer, sceneDurationSeconds, type SceneClip } from "@channelbase/production";
import { env } from "@channelbase/config";
import { MAX_VIDEO_SECONDS, sceneFormatOf, type DirectorSpec } from "@channelbase/shared";
import type { Asset } from "@channelbase/database";
import { createLogger } from "@channelbase/logger";
import { markCompleted, markFailedOrRetry, markRunning, enqueueNext } from "../lib/job-run.js";
import { publishEpisodeProgress } from "../lib/pubsub.js";
import { storage } from "../lib/provider-router.js";
import { sceneImageKey } from "../services/asset-generation.js";

const log = createLogger("worker:assemble-video");
// A placeholder "final video" is only acceptable when the whole pipeline runs on mocks (local dev).
const composer = new MediaComposer(storage, { allowMockOutput: env.VIDEO_PROVIDER === "mock" });

export interface AssembleVideoPayload {
  jobRunId: string;
  episodeId: string;
  channelId?: string;
}

export function toSrtTimestamp(totalSeconds: number): string {
  const ms = Math.round((totalSeconds % 1) * 1000);
  const totalWhole = Math.floor(totalSeconds);
  const h = Math.floor(totalWhole / 3600);
  const m = Math.floor((totalWhole % 3600) / 60);
  const s = totalWhole % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")},${String(ms).padStart(3, "0")}`;
}

export async function processAssembleVideo(payload: AssembleVideoPayload): Promise<void> {
  const { jobRunId, episodeId } = payload;
  await markRunning(jobRunId, "ASSEMBLY");

  try {
    const episode = await prisma.episode.findUniqueOrThrow({ where: { id: episodeId } });
    await prisma.episode.update({ where: { id: episodeId }, data: { status: "ASSEMBLY" } });
    await publishEpisodeProgress({ episodeId, status: "ASSEMBLY", progress: 80, message: "Assembling the final cut", timestamp: new Date().toISOString() });

    const scenes = await prisma.scene.findMany({ where: { episodeId }, orderBy: { sceneNumber: "asc" } });
    const [videoAssets, imageAssets, voiceAssets, musicAsset, logoAsset] = await Promise.all([
      prisma.asset.findMany({ where: { episodeId, type: "VIDEO", status: "READY" } }),
      prisma.asset.findMany({ where: { episodeId, type: "IMAGE", status: "READY" } }),
      prisma.asset.findMany({ where: { episodeId, type: "VOICE", status: "READY" } }),
      prisma.asset.findFirst({ where: { episodeId, type: "MUSIC", status: "READY" } }),
      prisma.asset.findFirst({ where: { channelId: episode.channelId, type: "LOGO", status: "READY" }, orderBy: { createdAt: "desc" } }),
    ]);

    const playable = (a: Asset | undefined) => (a?.storageKey && a.mimeType ? { storageKey: a.storageKey, mimeType: a.mimeType, durationSeconds: a.durationSeconds ?? undefined } : undefined);
    const visualOf = (scene: (typeof scenes)[number]): Omit<SceneClip, "voice"> | undefined => {
      const format = sceneFormatOf((scene.directorSpec ?? {}) as DirectorSpec);
      const image = playable(imageAssets.find((a) => a.idempotencyKey === sceneImageKey(scene.id)));
      if (format === "ai_motion") {
        const video = playable(videoAssets.find((a) => a.sceneId === scene.id));
        if (video) return { ...video, durationSeconds: video.durationSeconds ?? scene.durationEstimateSeconds, layout: "clip" };
        // A failed motion clip falls back to its keyframe, animated, rather than failing the video.
        if (image) log.warn({ episodeId, sceneId: scene.id }, "no motion clip for this scene; using its keyframe instead");
        return image ? { ...image, layout: "still", motion: "push" } : undefined;
      }
      if (!image) return undefined;
      if (format === "split_screen") {
        const second = playable(imageAssets.find((a) => a.idempotencyKey === sceneImageKey(scene.id, "secondary")));
        return second ? { ...image, layout: "split", second } : { ...image, layout: "still", motion: "handheld" };
      }
      return { ...image, layout: "still", motion: format === "talking_head" ? "handheld" : "push" };
    };

    // Every scene carries part of the story, so a scene without its visual fails the episode
    // (retrying production is free) instead of silently dropping that part of the narration.
    const visuals = scenes.map(visualOf);
    const missing = scenes.filter((_, i) => !visuals[i]);
    if (scenes.length === 0 || missing.length > 0) {
      throw new Error(
        scenes.length === 0 ? "The episode has no scenes to assemble." : `Visuals failed for scene${missing.length > 1 ? "s" : ""} ${missing.map((s) => s.sceneNumber).join(", ")} — retry production.`,
      );
    }

    const clips: SceneClip[] = scenes.map((scene, i) => ({
      ...visuals[i]!,
      voice: playable(voiceAssets.find((a) => a.sceneId === scene.id)),
    }));

    // Subtitles follow the same per-scene timing the composer uses.
    let cursor = 0;
    const srtBlocks = scenes
      .map((scene, i) => {
        const start = cursor;
        cursor += sceneDurationSeconds(clips[i]!);
        const text = scene.narration ?? "";
        return text.trim() ? `${i + 1}\n${toSrtTimestamp(start)} --> ${toSrtTimestamp(cursor - 0.2)}\n${text}\n` : null;
      })
      .filter(Boolean);

    const result = await composer.composeEpisode({
      clips,
      music: musicAsset?.storageKey && musicAsset.mimeType ? { storageKey: musicAsset.storageKey, mimeType: musicAsset.mimeType, durationSeconds: musicAsset.durationSeconds ?? undefined } : undefined,
      logo: logoAsset?.storageKey && logoAsset.mimeType ? { storageKey: logoAsset.storageKey, mimeType: logoAsset.mimeType } : undefined,
      subtitleSrt: srtBlocks.length ? srtBlocks.join("\n") : undefined,
      maxDurationSeconds: MAX_VIDEO_SECONDS,
      idempotencyKey: `final:${episodeId}`,
    });

    const finalAsset = await prisma.asset.upsert({
      where: { idempotencyKey: `final:${episodeId}` },
      update: { status: result.status, storageKey: result.storageKey, url: result.url, durationSeconds: result.durationSeconds, mimeType: result.mimeType, generationMetadata: result.metadata as never },
      create: {
        channelId: episode.channelId,
        episodeId,
        type: "FINAL_VIDEO",
        status: result.status,
        storageKey: result.storageKey,
        url: result.url,
        durationSeconds: result.durationSeconds,
        mimeType: result.mimeType,
        generationMetadata: result.metadata as never,
        idempotencyKey: `final:${episodeId}`,
      },
    });

    await prisma.episode.update({ where: { id: episodeId }, data: { finalAssetId: finalAsset.id } });
    log.info({ episodeId, finalAssetId: finalAsset.id }, "episode assembled");

    await markCompleted(jobRunId, { finalAssetId: finalAsset.id });
    await enqueueNext("GENERATE_THUMBNAIL", { episodeId, channelId: episode.channelId });
  } catch (err) {
    log.error({ err, episodeId }, "assembly stage failed");
    await prisma.episode.update({ where: { id: episodeId }, data: { status: "FAILED", lastError: err instanceof Error ? err.message : String(err) } }).catch(() => undefined);
    await publishEpisodeProgress({ episodeId, status: "FAILED", progress: 0, error: err instanceof Error ? err.message : String(err), timestamp: new Date().toISOString() });
    await markFailedOrRetry(jobRunId, "ASSEMBLE_VIDEO", payload as unknown as Record<string, unknown>, err);
  }
}

import { prisma } from "@channelbase/database";
import { formatShowsPresenter, sceneFormatOf, type BrandBible, type DirectorSpec } from "@channelbase/shared";
import { createLogger } from "@channelbase/logger";
import { markCompleted, markFailedOrRetry, markRunning, enqueueNext } from "../lib/job-run.js";
import { publishEpisodeProgress } from "../lib/pubsub.js";
import { ensurePresenterReference, generateSceneImageAsset } from "../services/asset-generation.js";
import { mapWithConcurrency } from "../lib/concurrency.js";

const log = createLogger("worker:generate-image");

export interface GenerateImagePayload {
  jobRunId: string;
  episodeId: string;
  channelId?: string;
  assetId?: string;
  regenerate?: boolean;
}

export async function processGenerateImage(payload: GenerateImagePayload): Promise<void> {
  const { jobRunId, episodeId } = payload;
  await markRunning(jobRunId, "ASSET_GENERATION");

  try {
    if (payload.assetId) {
      const asset = await prisma.asset.findUniqueOrThrow({ where: { id: payload.assetId }, include: { scene: true } });
      if (!asset.sceneId || !asset.scene?.directorSpec) throw new Error("Asset has no associated scene DirectorSpec to regenerate from.");
      await generateSceneImageAsset({
        channelId: asset.channelId,
        episodeId,
        sceneId: asset.sceneId,
        directorSpec: asset.scene.directorSpec as unknown as DirectorSpec,
        brand: (await currentBrand(asset.channelId))!,
        panel: asset.idempotencyKey?.startsWith("image-b:") ? "secondary" : "primary",
        force: true,
      });
      await markCompleted(jobRunId, { regenerated: asset.id });
      return;
    }

    const episode = await prisma.episode.findUniqueOrThrow({ where: { id: episodeId } });
    await prisma.episode.update({ where: { id: episodeId }, data: { status: "ASSET_GENERATION" } });
    await publishEpisodeProgress({ episodeId, status: "ASSET_GENERATION", progress: 28, message: "Generating scene visuals", timestamp: new Date().toISOString() });

    const brand = await currentBrand(episode.channelId);
    if (!brand) throw new Error("Channel has no BrandBible — cannot generate on-brand images.");

    const scenes = await prisma.scene.findMany({ where: { episodeId }, orderBy: { sceneNumber: "asc" } });
    const specs = scenes.filter((s) => s.directorSpec).map((s) => ({ sceneId: s.id, spec: s.directorSpec as unknown as DirectorSpec }));

    // The creator's reference portrait first, once, so the scenes drawn in parallel all use it.
    const presenter = specs.find(({ spec }) => spec.presenter && formatShowsPresenter(sceneFormatOf(spec)))?.spec.presenter;
    if (presenter) await ensurePresenterReference({ channelId: episode.channelId, episodeId, presenter, brand });

    // One image per scene, two for a split screen. They're independent, and each takes ~1 minute.
    const jobs = specs.flatMap(({ sceneId, spec }) =>
      sceneFormatOf(spec) === "split_screen" ? [{ sceneId, spec, panel: "primary" as const }, { sceneId, spec, panel: "secondary" as const }] : [{ sceneId, spec, panel: "primary" as const }],
    );
    const results = await mapWithConcurrency(jobs, 4, ({ sceneId, spec, panel }) =>
      generateSceneImageAsset({ channelId: episode.channelId, episodeId, sceneId, directorSpec: spec, brand, panel }),
    );
    const failures = results.filter((asset) => asset.status === "FAILED").length;

    log.info({ episodeId, sceneCount: scenes.length, failures }, "scene image generation pass complete");
    await markCompleted(jobRunId, { sceneCount: scenes.length, failures });
    await enqueueNext("GENERATE_VOICE", { episodeId, channelId: episode.channelId });
  } catch (err) {
    log.error({ err, episodeId }, "image generation stage failed");
    await publishEpisodeProgress({ episodeId, status: "FAILED", progress: 0, error: err instanceof Error ? err.message : String(err), timestamp: new Date().toISOString() });
    await markFailedOrRetry(jobRunId, "GENERATE_IMAGE", payload as unknown as Record<string, unknown>, err);
  }
}

async function currentBrand(channelId: string): Promise<BrandBible | null> {
  const row = await prisma.brandBible.findFirst({ where: { channelId }, orderBy: { version: "desc" } });
  return (row?.data as unknown as BrandBible) ?? null;
}

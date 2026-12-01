import { prisma } from "@channelbase/database";
import { createLogger } from "@channelbase/logger";
import { formatShowsPresenter, productionStyleOf, sceneFormatOf, speaksAloud, type ChannelSpec, type DirectorSpec, type NarratorVoice } from "@channelbase/shared";
import { markCompleted, markFailedOrRetry, markRunning, enqueueNext } from "../lib/job-run.js";
import { publishEpisodeProgress } from "../lib/pubsub.js";
import { generateSceneVoiceAsset } from "../services/asset-generation.js";

const log = createLogger("worker:generate-voice");
const DEFAULT_VOICE_ID = "mock-narrator-warm";
/** OpenAI voices for the on-camera creator; other providers ignore unknown ids and use their default. */
const CREATOR_VOICE = { female: "coral", male: "ash" } as const;

/**
 * The narrator the creator picked in the interview. OpenAI has no child voices, so a child is a
 * light base voice told to sound young.
 */
type Narrator = { gender: "female" | "male"; age: "adult" | "child" };
const NARRATOR: Record<NarratorVoice, { voiceId: string; voiceCharacter?: string; narrator: Narrator }> = {
  woman: { voiceId: CREATOR_VOICE.female, narrator: { gender: "female", age: "adult" } },
  man: { voiceId: CREATOR_VOICE.male, narrator: { gender: "male", age: "adult" } },
  girl: { voiceId: "coral", voiceCharacter: "a girl about 8 years old: a light, high, young child's voice, curious and lively, never an adult woman", narrator: { gender: "female", age: "child" } },
  boy: { voiceId: "alloy", voiceCharacter: "a boy about 9 years old: a light, high, young child's voice, playful and energetic, never an adult man", narrator: { gender: "male", age: "child" } },
};

/**
 * How every scene of this channel is voiced (one voice per channel) and its language: the narrator
 * the creator picked, else the on-camera creator's voice. `speaks` is false for captions-only channels.
 */
async function channelVoice(channelId: string) {
  const row = await prisma.channelSpecVersion.findFirst({ where: { channelId }, orderBy: { version: "desc" } });
  const spec = (row?.spec ?? {}) as unknown as Partial<ChannelSpec>;
  const style = productionStyleOf(spec);
  const narrator = spec.voiceStyle?.narratorVoice ? NARRATOR[spec.voiceStyle.narratorVoice] : undefined;
  return {
    speaks: speaksAloud(spec),
    voice: {
      voiceId: narrator?.voiceId ?? (style.presenter ? CREATOR_VOICE[style.presenter.gender] : DEFAULT_VOICE_ID),
      voiceCharacter: narrator?.voiceCharacter,
      // The same narrator, described, for providers with their own voices (ElevenLabs).
      narrator: narrator?.narrator ?? ({ gender: style.presenter?.gender ?? "female", age: "adult" } satisfies Narrator),
      language: spec.identity?.language,
    },
  };
}

/** A creator on camera talks to the viewer; a scene without them is voice-over. */
function delivery(scene: { directorSpec: unknown }): "creator" | "narrator" {
  const spec = scene.directorSpec as DirectorSpec | null;
  return spec && formatShowsPresenter(sceneFormatOf(spec)) ? "creator" : "narrator";
}

export interface GenerateVoicePayload {
  jobRunId: string;
  episodeId: string;
  channelId?: string;
  assetId?: string;
}

function sceneText(scene: { narration: string | null; dialogue: unknown }): string {
  const dialogue = (scene.dialogue as Array<{ line: string }>) ?? [];
  return [scene.narration, ...dialogue.map((d) => d.line)].filter(Boolean).join(" ");
}

export async function processGenerateVoice(payload: GenerateVoicePayload): Promise<void> {
  const { jobRunId, episodeId } = payload;
  await markRunning(jobRunId, "VOICE_GENERATION");

  try {
    if (payload.assetId) {
      const asset = await prisma.asset.findUniqueOrThrow({ where: { id: payload.assetId }, include: { scene: true } });
      if (!asset.sceneId || !asset.scene) throw new Error("Asset has no associated scene to regenerate voice from.");
      const { speaks, voice } = await channelVoice(asset.channelId);
      if (!speaks) {
        await markCompleted(jobRunId, { skipped: "captions-only channel" });
        return;
      }
      await generateSceneVoiceAsset({ channelId: asset.channelId, episodeId, sceneId: asset.sceneId, text: sceneText(asset.scene), ...voice, delivery: delivery(asset.scene), emotion: asset.scene.emotion ?? undefined, force: true });
      await markCompleted(jobRunId, { regenerated: asset.id });
      return;
    }

    const episode = await prisma.episode.findUniqueOrThrow({ where: { id: episodeId } });
    await prisma.episode.update({ where: { id: episodeId }, data: { status: "VOICE_GENERATION" } });
    await publishEpisodeProgress({ episodeId, status: "VOICE_GENERATION", progress: 45, message: "Recording narration and dialogue", timestamp: new Date().toISOString() });

    const scenes = await prisma.scene.findMany({ where: { episodeId }, orderBy: { sceneNumber: "asc" } });
    const { speaks, voice } = await channelVoice(episode.channelId);
    let generated = 0;
    // Captions-only channels have no voice: the words go on screen at assembly.
    for (const scene of speaks ? scenes : []) {
      const text = sceneText(scene);
      if (!text.trim()) continue;
      await generateSceneVoiceAsset({ channelId: episode.channelId, episodeId, sceneId: scene.id, text, ...voice, delivery: delivery(scene), emotion: scene.emotion ?? undefined });
      generated += 1;
    }

    log.info({ episodeId, generated }, "voice generation pass complete");
    await markCompleted(jobRunId, { generated });
    await enqueueNext("GENERATE_VIDEO", { episodeId, channelId: episode.channelId });
  } catch (err) {
    log.error({ err, episodeId }, "voice generation stage failed");
    await publishEpisodeProgress({ episodeId, status: "FAILED", progress: 0, error: err instanceof Error ? err.message : String(err), timestamp: new Date().toISOString() });
    await markFailedOrRetry(jobRunId, "GENERATE_VOICE", payload as unknown as Record<string, unknown>, err);
  }
}

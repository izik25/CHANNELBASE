/**
 * Pure functions that build ffmpeg argv arrays for one operation each.
 * Nothing here executes anything — FFmpegService.run() does. Keeping every
 * command in its own small builder means adding a new composition step
 * never means hand-editing a giant existing command string.
 */

export function buildConcatCommand(inputPaths: string[], outputPath: string): string[] {
  const inputArgs = inputPaths.flatMap((p) => ["-i", p]);
  const filterInputs = inputPaths.map((_, i) => `[${i}:v:0][${i}:a:0]`).join("");
  const filter = `${filterInputs}concat=n=${inputPaths.length}:v=1:a=1[outv][outa]`;
  return [...inputArgs, "-filter_complex", filter, "-map", "[outv]", "-map", "[outa]", "-c:v", "libx264", "-c:a", "aac", outputPath];
}

export function buildAudioMixCommand(params: { videoPath: string; narrationPath?: string; musicPath?: string; outputPath: string; musicVolume?: number }): string[] {
  const { videoPath, narrationPath, musicPath, outputPath, musicVolume = 0.25 } = params;
  const inputs = ["-i", videoPath];
  let idx = 1;
  let narrationLabel: string | undefined;
  let musicLabel: string | undefined;
  const filterParts: string[] = [];

  if (narrationPath) {
    inputs.push("-i", narrationPath);
    narrationLabel = `${idx}:a`;
    idx += 1;
  }
  if (musicPath) {
    inputs.push("-i", musicPath);
    filterParts.push(`[${idx}:a]volume=${musicVolume}[music]`);
    musicLabel = "music";
    idx += 1;
  }

  if (!narrationLabel && !musicLabel) {
    return [...inputs, "-c", "copy", outputPath];
  }

  // Bug this replaced: previously always wrote `amix=inputs=2` even with only one real
  // audio source connected (e.g. music with no narration), which is an invalid
  // filtergraph — and separately, nothing capped output length to the video's own
  // duration, so a mismatched (e.g. too-long) music/narration track silently stretched
  // the whole "final video" well past its actual content. `-shortest` below is the fix
  // for the second half: the master timeline is always the concatenated video.
  const sources = [narrationLabel && `[${narrationLabel}]`, musicLabel && `[${musicLabel}]`].filter((s): s is string => Boolean(s));
  if (sources.length === 2) {
    filterParts.push(`${sources.join("")}amix=inputs=2:duration=longest[outa]`);
  } else {
    filterParts.push(`${sources[0]}anull[outa]`);
  }

  return [...inputs, "-filter_complex", filterParts.join(";"), "-map", "0:v", "-map", "[outa]", "-c:v", "copy", "-c:a", "aac", "-shortest", outputPath];
}

export function buildSubtitleMuxCommand(videoPath: string, srtPath: string, outputPath: string): string[] {
  return ["-i", videoPath, "-i", srtPath, "-map", "0", "-map", "1", "-c", "copy", "-c:s", "mov_text", outputPath];
}

export function buildResizeCommand(inputPath: string, outputPath: string, width: number, height: number): string[] {
  return ["-i", inputPath, "-vf", `scale=${width}:${height}:force_original_aspect_ratio=decrease,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2`, outputPath];
}

/** Crops/pads a source clip to a 9:16 vertical frame for Shorts. */
export function buildShortsCropCommand(inputPath: string, outputPath: string, targetWidth = 1080, targetHeight = 1920): string[] {
  return [
    "-i",
    inputPath,
    "-vf",
    `scale=${targetWidth}:-2,crop=${targetWidth}:${targetHeight}`,
    "-c:a",
    "copy",
    outputPath,
  ];
}

export function buildLogoOverlayCommand(inputPath: string, logoPath: string, outputPath: string, position: "top-right" | "bottom-right" = "bottom-right"): string[] {
  const overlayPos = position === "top-right" ? "main_w-overlay_w-20:20" : "main_w-overlay_w-20:main_h-overlay_h-20";
  return ["-i", inputPath, "-i", logoPath, "-filter_complex", `overlay=${overlayPos}`, "-c:a", "copy", outputPath];
}

export function buildTrimCommand(inputPath: string, outputPath: string, startSeconds: number, endSeconds: number): string[] {
  return ["-ss", String(startSeconds), "-to", String(endSeconds), "-i", inputPath, "-c", "copy", outputPath];
}

export function buildExportCommand(inputPath: string, outputPath: string): string[] {
  return ["-i", inputPath, "-c:v", "libx264", "-preset", "medium", "-crf", "20", "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", outputPath];
}

// ---------------------------------------------------------------------------
// Real-episode assembly (see MediaComposer.composeEpisode)
// ---------------------------------------------------------------------------

export const EPISODE_WIDTH = 1280;
export const EPISODE_HEIGHT = 720;
export const EPISODE_FPS = 30;

/** Plays a clip forward then backward, so looping it to fill a long scene has no visible jump. */
export function buildPingPongCommand(inputPath: string, outputPath: string): string[] {
  return [
    "-i",
    inputPath,
    "-filter_complex",
    `[0:v]fps=${EPISODE_FPS},split[f][b];[b]reverse[r];[f][r]concat=n=2:v=1:a=0[v]`,
    "-map",
    "[v]",
    "-an",
    "-c:v",
    "libx264",
    "-preset",
    "veryfast",
    "-crf",
    "18",
    outputPath,
  ];
}

/**
 * One scene as a uniform segment (1280x720, 30fps, H.264, 48kHz stereo AAC) exactly
 * `durationSeconds` long: the clip loops to fill it and the scene's narration (or
 * silence) is padded to the same length, so segments concat without re-encoding.
 */
export function buildSceneSegmentCommand(params: { clipPath: string; voicePath?: string; durationSeconds: number; outputPath: string }): string[] {
  const d = params.durationSeconds.toFixed(3);
  const audioInput = params.voicePath ? ["-i", params.voicePath] : ["-f", "lavfi", "-t", d, "-i", "anullsrc=r=48000:cl=stereo"];
  const video = `[0:v]scale=${EPISODE_WIDTH}:${EPISODE_HEIGHT}:force_original_aspect_ratio=decrease,pad=${EPISODE_WIDTH}:${EPISODE_HEIGHT}:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=${EPISODE_FPS},trim=duration=${d},setpts=PTS-STARTPTS[v]`;
  const audio = `[1:a]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,apad,atrim=duration=${d},asetpts=PTS-STARTPTS[a]`;
  return [
    "-stream_loop",
    "-1",
    "-i",
    params.clipPath,
    ...audioInput,
    "-filter_complex",
    `${video};${audio}`,
    "-map",
    "[v]",
    "-map",
    "[a]",
    "-t",
    d,
    "-c:v",
    "libx264",
    "-preset",
    "veryfast",
    "-crf",
    "20",
    "-pix_fmt",
    "yuv420p",
    "-c:a",
    "aac",
    "-b:a",
    "192k",
    "-ar",
    "48000",
    params.outputPath,
  ];
}

/** Joins identically-encoded segments listed in a concat-demuxer file without re-encoding. */
export function buildConcatListCommand(listPath: string, outputPath: string): string[] {
  return ["-f", "concat", "-safe", "0", "-i", listPath, "-c", "copy", outputPath];
}

/** Lays a looped music bed under the video's own (narration) audio, keeping the video's length. */
export function buildMusicBedCommand(params: { videoPath: string; musicPath: string; outputPath: string; musicVolume?: number }): string[] {
  const volume = params.musicVolume ?? 0.12;
  return [
    "-i",
    params.videoPath,
    "-stream_loop",
    "-1",
    "-i",
    params.musicPath,
    "-filter_complex",
    `[1:a]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,volume=${volume}[m];[0:a][m]amix=inputs=2:duration=first:dropout_transition=0:normalize=0[a]`,
    "-map",
    "0:v",
    "-map",
    "[a]",
    "-c:v",
    "copy",
    "-c:a",
    "aac",
    "-b:a",
    "192k",
    "-shortest",
    params.outputPath,
  ];
}

/** Final pass: optional corner logo (scaled down), optional soft subtitles, web-ready MP4. */
export function buildFinalizeCommand(params: { videoPath: string; srtPath?: string; logoPath?: string; outputPath: string; maxSeconds?: number }): string[] {
  const inputs = ["-i", params.videoPath];
  const maps: string[] = [];
  const codec: string[] = [];
  let next = 1;
  let srtIndex: number | undefined;
  if (params.srtPath) {
    inputs.push("-i", params.srtPath);
    srtIndex = next++;
  }
  if (params.logoPath) {
    inputs.push("-i", params.logoPath);
    const logoIndex = next++;
    maps.push("-filter_complex", `[${logoIndex}:v]scale=120:-1,format=rgba,colorchannelmixer=aa=0.85[l];[0:v][l]overlay=W-w-24:H-h-24[v]`, "-map", "[v]");
    codec.push("-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p");
  } else {
    maps.push("-map", "0:v");
    codec.push("-c:v", "copy");
  }
  maps.push("-map", "0:a");
  if (params.maxSeconds) {
    // Hard length cap: fade the audio out over the last 1.5s instead of cutting mid-word.
    const fadeStart = Math.max(0, params.maxSeconds - 1.5).toFixed(2);
    codec.push("-af", `afade=t=out:st=${fadeStart}:d=1.5`, "-c:a", "aac", "-b:a", "192k", "-t", params.maxSeconds.toFixed(2));
  } else {
    codec.push("-c:a", "copy");
  }
  if (srtIndex !== undefined) {
    maps.push("-map", `${srtIndex}:0`);
    codec.push("-c:s", "mov_text");
  }
  return [...inputs, ...maps, ...codec, "-movflags", "+faststart", params.outputPath];
}

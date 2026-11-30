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

/** Encoding every scene segment shares, so segments concat without re-encoding. */
const SEGMENT_ENCODE = ["-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "192k", "-ar", "48000"];

/** The scene's narration (or silence) as 48kHz stereo, padded/cut to exactly the scene's length. */
function segmentAudio(voicePath: string | undefined, inputIndex: number, d: string): { input: string[]; filter: string } {
  return {
    input: voicePath ? ["-i", voicePath] : ["-f", "lavfi", "-t", d, "-i", "anullsrc=r=48000:cl=stereo"],
    filter: `[${inputIndex}:a]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,apad,atrim=duration=${d},asetpts=PTS-STARTPTS[a]`,
  };
}

/**
 * How a still is brought to life: "handheld" drifts gently like a phone held at arm's length
 * (a creator talking to camera); "push" slowly zooms in on the subject (a shot of the thing).
 */
export type StillMotion = "handheld" | "push";

/**
 * Animates one still to a `width`x`height` frame for `frames` frames (zoompan over a 2x
 * upscale, which keeps the motion smooth). Expressions avoid commas so they need no escaping.
 */
function stillMotionFilter(input: string, output: string, motion: StillMotion, width: number, height: number, frames: number): string {
  const center = { x: "iw/2-(iw/zoom/2)", y: "ih/2-(ih/zoom/2)" };
  const z = motion === "push" ? `1+0.12*on/${frames}` : `1.06+0.03*on/${frames}`;
  const x = motion === "push" ? center.x : `${center.x}+sin(on/17)*iw*0.004`;
  const y = motion === "push" ? center.y : `${center.y}+cos(on/23)*ih*0.004`;
  return `[${input}]scale=${width * 2}:${height * 2}:force_original_aspect_ratio=increase,crop=${width * 2}:${height * 2},zoompan=z='${z}':x='${x}':y='${y}':d=1:s=${width}x${height}:fps=${EPISODE_FPS},setsar=1[${output}]`;
}

/** One scene made from a single still (talking head, B-roll): animated, with its narration, `durationSeconds` long. */
export function buildStillSegmentCommand(params: { imagePath: string; voicePath?: string; durationSeconds: number; motion: StillMotion; outputPath: string }): string[] {
  const d = params.durationSeconds.toFixed(3);
  const frames = Math.ceil(params.durationSeconds * EPISODE_FPS);
  const audio = segmentAudio(params.voicePath, 1, d);
  const video = `${stillMotionFilter("0:v", "m", params.motion, EPISODE_WIDTH, EPISODE_HEIGHT, frames)};[m]format=yuv420p,trim=duration=${d},setpts=PTS-STARTPTS[v]`;
  return ["-loop", "1", "-framerate", String(EPISODE_FPS), "-t", d, "-i", params.imagePath, ...audio.input, "-filter_complex", `${video};${audio.filter}`, "-map", "[v]", "-map", "[a]", "-t", d, ...SEGMENT_ENCODE, params.outputPath];
}

/**
 * One split-screen scene: two stills side by side (stacked on a vertical frame), the creator in
 * the first panel with a handheld drift and the subject in the second with a slow push-in,
 * divided by a thin light line.
 */
export function buildSplitSegmentCommand(params: { firstPath: string; secondPath: string; voicePath?: string; durationSeconds: number; outputPath: string }): string[] {
  const d = params.durationSeconds.toFixed(3);
  const frames = Math.ceil(params.durationSeconds * EPISODE_FPS);
  const vertical = EPISODE_HEIGHT > EPISODE_WIDTH;
  const panelW = vertical ? EPISODE_WIDTH : EPISODE_WIDTH / 2;
  const panelH = vertical ? EPISODE_HEIGHT / 2 : EPISODE_HEIGHT;
  const divider = vertical ? `drawbox=x=0:y=${panelH - 2}:w=iw:h=4:color=white@0.85:t=fill` : `drawbox=x=${panelW - 2}:y=0:w=4:h=ih:color=white@0.85:t=fill`;
  const audio = segmentAudio(params.voicePath, 2, d);
  const video = [
    stillMotionFilter("0:v", "p0", "handheld", panelW, panelH, frames),
    stillMotionFilter("1:v", "p1", "push", panelW, panelH, frames),
    `[p0][p1]${vertical ? "vstack" : "hstack"}=inputs=2,${divider},format=yuv420p,trim=duration=${d},setpts=PTS-STARTPTS[v]`,
  ].join(";");
  const still = (path: string) => ["-loop", "1", "-framerate", String(EPISODE_FPS), "-t", d, "-i", path];
  return [...still(params.firstPath), ...still(params.secondPath), ...audio.input, "-filter_complex", `${video};${audio.filter}`, "-map", "[v]", "-map", "[a]", "-t", d, ...SEGMENT_ENCODE, params.outputPath];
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

/**
 * Burned-in captions, styled like short-form video captions: bold white, black outline, lower
 * middle. Sizes are in libass's 288-line SRT canvas. DejaVu Sans covers Hebrew, Arabic and
 * Cyrillic; libass with fribidi lays out right-to-left text.
 */
export const BURNED_CAPTION_STYLE = "FontName=DejaVu Sans,Bold=1,FontSize=18,PrimaryColour=&H00FFFFFF,OutlineColour=&H00000000,BorderStyle=1,Outline=2,Shadow=0,Alignment=2,MarginV=28";

/**
 * Final pass: optional corner logo (scaled down), subtitles, web-ready MP4. Subtitles are a soft
 * track by default; with `burnSubtitles` they're drawn into the picture instead (YouTube and the
 * social apps ignore soft tracks inside the file). A burned `srtPath` must be a bare file name in
 * the ffmpeg run's working directory.
 */
export function buildFinalizeCommand(params: { videoPath: string; srtPath?: string; burnSubtitles?: boolean; logoPath?: string; outputPath: string; maxSeconds?: number }): string[] {
  const inputs = ["-i", params.videoPath];
  const maps: string[] = [];
  const codec: string[] = [];
  let next = 1;
  const burn = Boolean(params.srtPath && params.burnSubtitles);
  let srtIndex: number | undefined;
  if (params.srtPath && !burn) {
    inputs.push("-i", params.srtPath);
    srtIndex = next++;
  }
  const subtitlesFilter = burn ? `subtitles=${params.srtPath}:charenc=UTF-8:force_style='${BURNED_CAPTION_STYLE}'` : undefined;
  if (params.logoPath) {
    inputs.push("-i", params.logoPath);
    const logoIndex = next++;
    const base = subtitlesFilter ? `[0:v]${subtitlesFilter}[s];[s]` : "[0:v]";
    maps.push("-filter_complex", `[${logoIndex}:v]scale=120:-1,format=rgba,colorchannelmixer=aa=0.85[l];${base}[l]overlay=W-w-24:H-h-24[v]`, "-map", "[v]");
    codec.push("-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p");
  } else if (subtitlesFilter) {
    maps.push("-filter_complex", `[0:v]${subtitlesFilter}[v]`, "-map", "[v]");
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

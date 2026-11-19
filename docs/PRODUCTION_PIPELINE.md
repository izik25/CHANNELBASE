# Production pipeline

## Job chain

`POST /episodes/:id/generate` creates a `JobRun(GENERATE_SCRIPT)` and enqueues it. Each processor
in `apps/worker/src/processors/` does one pipeline stage, updates `Episode.status`, publishes an
`EpisodeProgressEvent` over Redis pub/sub (consumed by the episode page's SSE stream), and enqueues
the next job type on success:

```
GENERATE_SCRIPT     Episode → SCRIPTING → SCRIPT_REVIEW      (ScriptEngine, full scene-by-scene script)
      ↓
BREAKDOWN_EPISODE   → SCENE_BREAKDOWN                        (creates Scene+Shot rows, compiles DirectorSpec per scene)
      ↓
GENERATE_IMAGE      → ASSET_GENERATION                       (one IMAGE asset per scene, two for a split screen)
      ↓
GENERATE_VOICE      → VOICE_GENERATION                       (one VOICE asset per scene with dialogue/narration)
      ↓
GENERATE_VIDEO      → VIDEO_GENERATION                        (one VIDEO asset per ai_motion scene — at most one per video)
      ↓
GENERATE_MUSIC      (still VIDEO_GENERATION)                  (one MUSIC asset for the episode)
      ↓
ASSEMBLE_VIDEO       → ASSEMBLY                               (MediaComposer → FINAL_VIDEO asset)
      ↓
GENERATE_THUMBNAIL   (still ASSEMBLY)                          (ThumbnailEngine → THUMBNAIL asset)
      ↓
GENERATE_METADATA    → QUALITY_REVIEW → READY                 (MetadataEngine, then QualityEngine → QualityReview row)
```

`CREATE_CHANNEL` is a separate, self-contained job (not part of the episode chain) that runs the
whole channel-creation workflow (`apps/worker/src/processors/create-channel.ts`) in one job,
publishing one `ChannelBuildProgressEvent` per named stage (`packages/shared/src/build-progress.ts`)
— this is deliberately a single long job rather than a chain, since the UI only needs 7 coarse
milestones, not per-substep granularity.

`GENERATE_BRAND`, `GENERATE_CHARACTERS`, and `GENERATE_CONTENT_PLAN` also exist as standalone job
types for future "regenerate this" actions, reusing the same channel-brain engines the initial
build uses.

## Visual formats (UGC-first)

Generated video is the expensive part of a video, so most scenes are built from stills
(`packages/shared/src/scene-format.ts`). Each scene has a `format`:

- `talking_head`: the channel's on-camera creator talking to their phone camera (selfie framing);
  assembled as the still with a gentle handheld drift.
- `split_screen`: the creator on one half, the subject on the other (two square images, side by
  side on a 16:9 frame, stacked on a vertical one, with a thin divider).
- `broll`: a full-frame shot of the subject with a slow push-in.
- `ai_motion`: a real generated clip (Seedance). At most `MOTION_SCENES_PER_VIDEO` (1) per video:
  the breakdown step turns any extra into `broll` (`applyMotionBudget`). If the clip fails, assembly
  animates its keyframe instead of failing the video.

The channel's `ChannelSpec.productionStyle` holds the format mix the Channel Brain took from the
creator's request (default: talking_head, split_screen, broll, ai_motion) and the recurring creator
(`presenter`: description and gender); read it with `productionStyleOf()`, since specs saved
before it existed don't have one. The script engine picks a format per scene from that mix. The
creator's face stays the same across scenes and videos: the image stage draws a reference portrait
once per channel (Asset `presenter:<channelId>:<hash>`) and passes it to gpt-image-2 as a reference
image (`images.edit`, high input fidelity) for every scene that shows them.

Hebrew channels: the script engine adds native spoken-Hebrew rules (`hebrewSpeechRules` in
`packages/shared/src/language.ts`): everyday Israeli Hebrew, no formal or translated phrasing,
consistent grammatical gender, numbers as words. The OpenAI TTS gets Israeli-accent instructions, and
creator scenes are voiced as a creator talking to camera, in a voice matching the presenter's gender.

Scene specs and scripts stored before formats existed parse as `ai_motion`, so in-flight episodes
keep working (with the motion budget applied on a new breakdown).

## Autopilot

Every channel has an `approvalMode`. New channels start on `AUTOPILOT` (the creator can switch to
`MANUAL` in the channel's Settings tab). In manual mode nothing happens until the creator clicks
Start and Publish on an episode.

On autopilot, the worker runs a recurring BullMQ job (`AUTOPILOT_TICK`, every 5 minutes, one pass
at a time via a Redis lock; `apps/worker/src/autopilot/scheduler.ts`). Each pass, for every ACTIVE
channel on autopilot:

1. **Stalled productions** (an in-production episode with no job activity for 2h, e.g. a lost job)
   are marked FAILED.
2. **Failed productions** are retried automatically up to 2 times, 15 minutes after the failure,
   resuming from the visuals when the script exists (the same rule as the Retry button; retries
   don't use up another video).
3. **Finished (READY) videos** are uploaded to the channel's connected YouTube account if their
   quality review passes (score ≥ 50 and no risk flags). Flagged videos wait for the creator's
   Publish click. A failed upload is never retried automatically (a retry after a half-finished
   upload could publish twice); it's listed on the channel page instead.
4. **The next video starts** when the plan's pace allows it: a plan's N videos are spread evenly
   over its billing period (slot i opens at `periodStart + i·period/N`, slot 0 immediately;
   `packages/shared/src/autopilot.ts`). At most one video per account per pass, at most one in
   production per channel, nothing at all until a YouTube channel is connected. The video is
   claimed from the plan with the same `claimVideoForEpisode` the Start button uses
   (`packages/ai/src/video-quota.ts`). Admins without a plan get 4 videos per calendar month.
5. **Ideas**: the next IDEA episode, else one made from the next unused content-plan item; when the
   calendar is used up, a `GENERATE_CONTENT_PLAN` job makes the next 30 days (told to avoid the
   channel's earlier ideas), at most once a day.

Every job autopilot queues carries an idempotency key (`autopilot-start:`, `autopilot-retry:`,
`autopilot-publish:`, `autopilot-plan:`), and every state change is a conditional update
(IDEA→PLANNED, FAILED→…, READY→SCHEDULED), so overlapping passes or a simultaneous click by the
creator can't start, retry or publish anything twice. `GET /channels/:id/autopilot` reports the
state the channel page shows (next video, what's in production, what waits for the creator).
`AUTOPILOT_PAUSED=true` stops it all without changing any channel's mode.

The integration test `apps/worker/src/autopilot/__tests__/scheduler.integration.test.ts` runs the
scheduler against a real, disposable Postgres schema (see its header for how).

## Spend safety cap (admin)

The admin panel's "Safety cap" tab sets optional caps on estimated provider spend
(`packages/ai/src/spend-guard.ts`, stored in `PlatformSetting["spend-guard"]`): a total for the
whole platform per calendar month (UTC); a cap per account **by plan**, counted over that account's
own billing period (plans include different numbers of videos, so one number for everyone doesn't
fit); and one for accounts without a plan (free channel builds, admins testing autopilot), per
calendar month. Settings saved before caps were per plan carry their single per-account cap over
to every plan until re-saved. Spend is computed
from the units every provider call recorded in `UsageEvent` (tokens, images, seconds of video,
voice and music) times the admin's unit prices, so correcting a price after reading the real
OpenAI/Replicate bills corrects the month's numbers at once.

LLM tokens are captured with an AsyncLocalStorage scope (`packages/providers/src/usage-scope.ts`):
the OpenAI/Anthropic providers report each completion's usage, the worker wraps every job in
`withLLMUsage` and records one `llm:<JOB_TYPE>` UsageEvent per model against the channel's owner
(`apps/worker/src/lib/llm-usage.ts`); the API does the same for name suggestions.

When a cap is reached, nothing new that costs money starts: autopilot starts and retries, the
Start/Retry button, channel builds and logo drafts (`503 PRODUCTION_PAUSED`; customers only see
"paused for a short while", and an autopilot channel shows ON_HOLD). Work already in production
finishes. An admin's own clicks are never blocked; autopilot is, for everyone. The first trip of
each cap in a month writes an AuditLog entry (`spend_guard.total_cap`, once a month / `spend_guard.user_cap`, once per account per billing period),
shows a banner in the admin panel and emails the alert address (or every admin) when
`RESEND_API_KEY` is set.

## A failed scene doesn't restart the episode

Each scene's image/voice/video generation is a separate `Asset` row keyed by
`idempotencyKey: "image:${sceneId}"` etc. If one scene's provider call fails, that Asset is marked
`FAILED` and the loop continues to the next scene — the stage-level job still completes. The
episode page lets you click any individual asset to regenerate just that one
(`POST /episodes/:id/assets/:assetId/regenerate`), which re-runs the single-scene generation
function directly (no need to re-run the whole episode).

## Retries

`markFailedOrRetry` (`apps/worker/src/lib/job-run.ts`) is called from every processor's catch
block. If `JobRun.attemptCount < maxAttempts` (default 3), it re-enqueues with exponential backoff
(`2^attempt * 2000ms`) and status `RETRYING`; once attempts are exhausted, status becomes `FAILED`
and it shows up in the admin "failed jobs" list with a one-click retry.

## Composition & the ffmpeg fallback

`MediaComposer` (`packages/production/src/composer.ts`) only runs real ffmpeg composition when
ffmpeg is installed **and** every input asset is a real playable file (not a mock placeholder).
Otherwise it writes a JSON manifest listing exactly what would have been composed (clip order,
narration, music, logo, subtitles) as the `FINAL_VIDEO` asset. Command construction is never an
inline giant string — every operation (concat, audio mix, subtitle mux, resize, Shorts crop, logo
overlay, trim, export) is its own small builder function in
`packages/production/src/command-builders.ts` returning an argv array for `FFmpegService.run()`.

## Quality review

`QualityEngine` (`packages/channel-brain/src/quality-engine.ts`) combines two heuristics computed
directly from data (`missingAssets`, `durationCompliance`) with seven LLM-scored dimensions
(originality vs. prior episodes, visual/script/hook repetition, character/brand/continuity
consistency). The overall score is a simple average; scores below threshold on repetition or
completion checks flag `riskCategories` (`REPETITION_RISK`, `LOW_VALUE_AUTOMATION_RISK`). This is
an editorial signal for the creator, not a monetization or policy guarantee.

import { z } from "zod";

/**
 * How a scene is shown. Real AI motion (a generated video clip) is by far the most expensive
 * thing in a video, so most scenes use UGC-style formats built from still images that the
 * assembly step animates (handheld drift, slow push-in, split screen). Each video gets at most
 * MOTION_SCENES_PER_VIDEO real motion clips, spent where they matter most (usually the hook).
 *
 * - talking_head: a creator talking straight to the phone camera, selfie framing, real setting.
 * - split_screen: two panels at once: the creator on one side, what they talk about on the other.
 * - broll: one full-frame shot of the subject itself (a product, a place, an example).
 * - ai_motion: a real moving shot, generated as video. Budgeted; extra ones become broll.
 */
export const SCENE_FORMATS = ["talking_head", "split_screen", "broll", "ai_motion"] as const;
export const sceneFormatSchema = z.enum(SCENE_FORMATS);
export type SceneFormat = z.infer<typeof sceneFormatSchema>;

/** Real AI motion clips allowed in one video; every other scene is animated from stills for free. */
export const MOTION_SCENES_PER_VIDEO = 1;

/** A stored scene spec's format; specs compiled before formats existed were all real motion. */
export function sceneFormatOf(spec: { format?: SceneFormat | undefined }): SceneFormat {
  return spec.format ?? "ai_motion";
}

/** Formats that show the channel's on-camera creator. */
export function formatShowsPresenter(format: SceneFormat): boolean {
  return format === "talking_head" || format === "split_screen";
}

export const presenterSchema = z.object({
  /** Who talks to the camera, concretely enough to draw the same person every time (age, look, clothes, setting). */
  description: z.string().min(1),
  gender: z.enum(["female", "male"]).default("female"),
});
export type Presenter = z.infer<typeof presenterSchema>;

export const productionStyleSchema = z.object({
  /** The formats this channel's videos mix, most used first — taken from what the creator asked for. */
  formats: z.array(sceneFormatSchema).min(1),
  /** The recurring on-camera creator for talking_head / split_screen scenes. */
  presenter: presenterSchema.optional(),
  /** Anything specific the creator asked for about the look, e.g. "product on the bottom half". */
  notes: z.string().optional(),
});
export type ProductionStyle = z.infer<typeof productionStyleSchema>;

/** UGC-first: a creator on camera, split screens, and shots of the subject. */
export const DEFAULT_PRODUCTION_STYLE: ProductionStyle = { formats: ["talking_head", "split_screen", "broll", "ai_motion"] };

/**
 * A channel's production style, ready to use. A stored spec may predate production styles (or hold
 * a malformed one): that falls back to the default. The on-camera formats need a defined creator —
 * without one, every scene would draw a different face — so a style without a presenter drops them.
 */
export function productionStyleOf(spec: { productionStyle?: unknown }): ProductionStyle {
  const parsed = productionStyleSchema.safeParse(spec.productionStyle);
  const style = parsed.success ? parsed.data : DEFAULT_PRODUCTION_STYLE;
  if (style.presenter) return style;
  const formats = style.formats.filter((f) => !formatShowsPresenter(f));
  return { ...style, formats: formats.length ? formats : ["broll", "ai_motion"] };
}

/**
 * Enforces the motion budget on a video's scenes: the first `budget` ai_motion scenes keep
 * motion; any after that, and every ai_motion scene in a channel that didn't ask for it,
 * become broll (the same shot, animated from a still).
 */
export function applyMotionBudget<T extends { format: SceneFormat }>(scenes: T[], allowed: SceneFormat[], budget = MOTION_SCENES_PER_VIDEO): T[] {
  let used = 0;
  return scenes.map((scene) => {
    if (scene.format !== "ai_motion") return scene;
    if (allowed.includes("ai_motion") && used < budget) {
      used += 1;
      return scene;
    }
    return { ...scene, format: "broll" };
  });
}

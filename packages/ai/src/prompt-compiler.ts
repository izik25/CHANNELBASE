import { sceneFormatOf, type BrandBible, type CharacterDraft, type DirectorSpec, type GenerationRequest, type LocationDraft, type Presenter, type ThumbnailSpec } from "@channelbase/shared";

/** Which image of a scene: the main one, or a split screen's second panel. */
export type ScenePanel = "primary" | "secondary";

/** What makes a frame read as creator-made (UGC) rather than produced. */
const UGC_LOOK = "Authentic creator-made look, as if filmed on a modern smartphone: natural light, real everyday setting, slight depth of field, no studio polish, no text or captions in the image.";

/**
 * Turns provider-agnostic structured context (ChannelSpec/BrandBible/
 * CharacterBible/WorldBible/DirectorSpec) into a GenerationRequest — the
 * last provider-agnostic shape in the pipeline. Nothing here knows about any
 * specific image/video/voice model's prompt syntax; that translation is the
 * provider adapter's job (packages/providers). This class only knows how to
 * merge brand/character/world consistency rules into coherent prompt text.
 */
export class PromptCompiler {
  compileCharacterVisualPrompt(character: Pick<CharacterDraft, "visualPrompt" | "consistencyRules">, brand: BrandBible): string {
    const rules = character.consistencyRules.length ? ` Consistency rules: ${character.consistencyRules.join("; ")}.` : "";
    return `${character.visualPrompt} Rendered in the channel's established style: ${brand.style.illustrationStyle}, ${brand.style.lighting ?? "balanced lighting"}.${rules}`;
  }

  compileLocationVisualPrompt(location: Pick<LocationDraft, "visualPrompt">, brand: BrandBible): string {
    return `${location.visualPrompt} Consistent with brand background style: ${brand.style.backgroundStyle ?? brand.style.illustrationStyle}.`;
  }

  /**
   * One image of a scene, framed for its format: a selfie-style frame of the creator
   * (talking_head), the two panels of a split screen (square, to be cropped to half the frame),
   * or a full-frame shot of the subject (broll, and the keyframe of an ai_motion clip).
   * `hasPresenterReference` says the creator's reference photo is attached, so the prompt points
   * at it instead of re-describing a face the model would draw differently each time.
   */
  compileSceneImageRequest(params: {
    directorSpec: DirectorSpec;
    brand: BrandBible;
    idempotencyKey: string;
    panel?: ScenePanel;
    hasPresenterReference?: boolean;
  }): GenerationRequest {
    const { directorSpec: d, brand, idempotencyKey } = params;
    const format = sceneFormatOf(d);
    const panel = params.panel ?? "primary";
    const style = `${d.visualStyle}, ${brand.style.illustrationStyle}.`;
    const characterFragments = d.characters.map((c) => `${c.name}: ${c.visualPrompt}`).join(". ");
    const locationFragment = d.location ? `Setting: ${d.location.visualPrompt}.` : "";
    const presenter = d.presenter ? presenterFragment(d.presenter, params.hasPresenterReference ?? false) : "";
    const square = format === "split_screen";

    let parts: string[];
    if (format === "split_screen" && panel === "secondary") {
      parts = [style, `Close, clear shot of: ${d.secondaryVisual ?? d.action}.`, "The subject fills a square frame, centered, nothing important near the edges.", `Mood: ${d.mood}.`, UGC_LOOK];
    } else if (format === "talking_head" || format === "split_screen") {
      parts = [
        style,
        format === "talking_head"
          ? "Selfie video frame: a creator holding their phone at arm's length, talking straight into the lens, eye contact with the viewer, head and shoulders in frame."
          : "A creator in a medium close-up reacting and talking to the camera, centered in a square frame with room above the head.",
        presenter,
        d.visual ? `In this moment: ${d.visual}.` : `In this moment: ${d.action}.`,
        locationFragment,
        `Expression and mood: ${d.emotion}, ${d.mood}.`,
        UGC_LOOK,
      ];
    } else {
      parts = [
        style,
        characterFragments,
        locationFragment,
        d.visual ? `Shot: ${d.visual}.` : "",
        `Action: ${d.action}.`,
        `Camera: ${d.camera.shotType} shot, ${d.camera.movement} movement, ${d.camera.framing} framing.`,
        `Lighting: ${d.lighting}. Mood: ${d.mood}.`,
        ...brand.style.compositionRules,
      ];
    }
    const prompt = parts.filter(Boolean).join(" ");

    const negativePrompt = [
      ...d.negativeInstructions,
      ...d.characters.map((c) => c.negativePrompt).filter(Boolean),
      d.location?.negativePrompt ?? "",
      ...brand.doNotUseRules,
    ]
      .filter(Boolean)
      .join(", ");

    return {
      assetType: "IMAGE",
      prompt,
      negativePrompt,
      referenceImageKeys: [],
      style: brand.style.illustrationStyle,
      width: square ? 1024 : 1920,
      height: square ? 1024 : 1080,
      metadata: { sceneId: d.sceneId, shotId: d.shotId, format, panel },
      idempotencyKey,
    };
  }

  compileSceneVideoRequest(params: { directorSpec: DirectorSpec; brand: BrandBible; idempotencyKey: string }): GenerationRequest {
    const { directorSpec: d, brand, idempotencyKey } = params;
    const prompt = [
      `${d.visualStyle}, ${brand.style.illustrationStyle}.`,
      `Action: ${d.action}.`,
      `Camera: ${d.camera.shotType}, ${d.camera.movement}.`,
      `Mood: ${d.mood}. Transition out: ${d.transition}.`,
      d.continuityConstraints.length ? `Continuity: ${d.continuityConstraints.join("; ")}.` : "",
    ]
      .filter(Boolean)
      .join(" ");

    return {
      assetType: "VIDEO",
      prompt,
      negativePrompt: d.negativeInstructions.join(", "),
      referenceImageKeys: [],
      style: brand.style.illustrationStyle,
      durationSeconds: d.durationSeconds,
      metadata: { sceneId: d.sceneId, shotId: d.shotId, directorSpec: d },
      idempotencyKey,
    };
  }

  /** The channel creator's reference portrait: drawn once, then attached to every scene that shows them. */
  compilePresenterReferenceRequest(params: { presenter: Presenter; brand: BrandBible; idempotencyKey: string }): GenerationRequest {
    const { presenter, brand, idempotencyKey } = params;
    return {
      assetType: "IMAGE",
      prompt: [
        `${brand.style.illustrationStyle}.`,
        `Portrait of the channel's on-camera creator: ${presenter.description}.`,
        "Head and shoulders, facing the camera, friendly natural expression, even soft light, plain uncluttered background, face clearly visible.",
        UGC_LOOK,
      ].join(" "),
      negativePrompt: brand.doNotUseRules.join(", "),
      referenceImageKeys: [],
      style: brand.style.illustrationStyle,
      width: 1024,
      height: 1024,
      metadata: { presenter: true },
      idempotencyKey,
    };
  }

  compileVoiceRequest(params: { text: string; voiceId: string; emotion?: string; idempotencyKey: string }): GenerationRequest {
    return {
      assetType: "VOICE",
      prompt: params.text,
      text: params.text,
      voiceId: params.voiceId,
      negativePrompt: "",
      referenceImageKeys: [],
      metadata: { emotion: params.emotion },
      idempotencyKey: params.idempotencyKey,
    };
  }

  compileThumbnailRequest(params: { spec: ThumbnailSpec; brand: BrandBible; idempotencyKey: string }): GenerationRequest {
    const { spec, brand, idempotencyKey } = params;
    const prompt = [
      `YouTube thumbnail, ${brand.style.illustrationStyle}.`,
      `Headline text: "${spec.headline}".`,
      spec.characterNames.length ? `Featuring: ${spec.characterNames.join(", ")}.` : "",
      `Emotion: ${spec.emotion}. Scene: ${spec.scene}.`,
      `Composition: ${spec.composition}. Background: ${spec.background}.`,
      `Visual hook: ${spec.visualHook}.`,
      ...brand.style.thumbnailRules,
      ...spec.brandRules,
    ]
      .filter(Boolean)
      .join(" ");

    return {
      assetType: "THUMBNAIL",
      prompt,
      negativePrompt: brand.doNotUseRules.join(", "),
      referenceImageKeys: [],
      style: brand.style.illustrationStyle,
      width: 1280,
      height: 720,
      metadata: { textPlacement: spec.textPlacement },
      idempotencyKey,
    };
  }

  compileBrandAssetRequest(params: { kind: "LOGO" | "AVATAR" | "BANNER"; brand: BrandBible; idempotencyKey: string }): GenerationRequest {
    const { kind, brand, idempotencyKey } = params;
    const promptByKind: Record<typeof kind, string> = {
      LOGO: brand.logoPrompt,
      AVATAR: brand.avatarPrompt,
      BANNER: brand.bannerPrompt,
    };
    const dimensionsByKind: Record<typeof kind, { width: number; height: number }> = {
      LOGO: { width: 512, height: 512 },
      AVATAR: { width: 800, height: 800 },
      BANNER: { width: 2560, height: 1440 },
    };
    return {
      assetType: kind,
      prompt: `${promptByKind[kind]} Style: ${brand.style.illustrationStyle}. Colors: ${brand.style.primaryColors.join(", ")}.`,
      negativePrompt: brand.doNotUseRules.join(", "),
      referenceImageKeys: [],
      style: brand.style.illustrationStyle,
      ...dimensionsByKind[kind],
      metadata: {},
      idempotencyKey,
    };
  }
}

function presenterFragment(presenter: Presenter, hasReference: boolean): string {
  return hasReference
    ? `The creator is exactly the person in the reference image: same face, hair, age and build (${presenter.description}).`
    : `The creator: ${presenter.description}.`;
}

import { z } from "zod";
import { prisma } from "@channelbase/database";
import { UsageRecorder } from "@channelbase/ai";
import { env } from "@channelbase/config";
import { generateMonogramLogoPng, LOGO_SIZE, normalizeLogoImage, OpenAIImageProvider, type ImageGenerationRequest } from "@channelbase/providers";
import { providerRouter } from "../lib/providers.js";
import { HttpError } from "../plugins/error-handler.js";

/**
 * The new-channel wizard's name and logo steps. These run inline in the API rather than in the
 * worker because the user is looking at the screen waiting for them, and each is a single
 * provider call.
 */

export interface NameSuggestion {
  name: string;
  tagline: string;
}

const nameSuggestionsSchema = z.object({
  suggestions: z
    .array(z.object({ name: z.string().min(2).max(40), tagline: z.string().min(2).max(90) }))
    .min(3)
    .max(6),
});

const NAMING_SYSTEM_PROMPT = `You are a naming expert for YouTube channels. Names you suggest are short (1-3 words),
memorable, easy to spell and say, brandable as a logo and a handle, and clearly fit the niche
and audience. Never end a name with "Channel" or "TV" and never reuse a well-known existing
channel or brand name. Write names and taglines in the same language as the channel idea.`;

/** The first logo plus two more tries; after that it's keep one or upload. */
export const MAX_LOGO_DRAFTS_PER_CHANNEL = 3;
/** Caps real image spend per account across all of its channels. */
const MAX_LOGO_DRAFTS_PER_USER_PER_DAY = 12;

const usageRecorder = new UsageRecorder();

function isMockProvider(category: "llm" | "image", name: string): boolean {
  return providerRouter.listProviders(category).find((p) => p.name === name)?.isMock ?? true;
}

export async function suggestChannelNames(prompt: string, exclude: string[] = []): Promise<NameSuggestion[]> {
  const avoid = exclude.length ? `\n\nDo not suggest any of these again: ${exclude.map((n) => `"${n}"`).join(", ")}.` : "";
  const routed = await providerRouter.generateStructured({
    systemPrompt: NAMING_SYSTEM_PROMPT,
    prompt: `Suggest 5 distinct name options, each with a tagline under 10 words, for this channel idea:\n\n"""${prompt}"""${avoid}`,
    schema: nameSuggestionsSchema,
    maxTokens: 800,
    temperature: 0.9,
  });
  // The mock LLM fills every field from the same seed words, so all five would come back as the
  // identical "The ... Channel" — build varied options from the idea's keywords instead.
  if (isMockProvider("llm", routed.provider)) return keywordNameSuggestions(prompt, exclude);
  return routed.result.suggestions;
}

const GENERIC_WORDS = new Set(
  (
    "and the for are its our two all any but not can how who why what when about with that this from into your their them they " +
    "will would every each week weekly daily long short shorts video videos channel youtube english hebrew spanish bilingual " +
    "focused focus aged ages years funny fast paced punchy editing only minute minutes episode episodes content create make " +
    "creating calm cinematic style based like adults teens kids children people busy life " +
    "ערוץ יוטיוב סרטונים סרטון על עם של לכל כל גם רק את זה זו שלי בשביל עבור לילדים ילדים למבוגרים בגילאי גיל פעמים בשבוע שבוע"
  ).split(" "),
);

type Pattern = (a: string, b: string) => { name: string; tagline: string };

const ENGLISH_PATTERNS: Pattern[] = [
  (a, b) => ({ name: `${a} ${b}`, tagline: `Your weekly dose of ${a.toLowerCase()} and ${b.toLowerCase()}.` }),
  (a) => ({ name: `The ${a} Lab`, tagline: `Where ${a.toLowerCase()} gets interesting.` }),
  (_a, b) => ({ name: `The ${b} Club`, tagline: `Everything ${b.toLowerCase()}, together.` }),
  (a) => ({ name: `${a} Quest`, tagline: `New ${a.toLowerCase()} adventures every week.` }),
  (a, b) => ({ name: `${a} & ${b}`, tagline: `Stories of ${a.toLowerCase()} and ${b.toLowerCase()}.` }),
  (a) => ({ name: `Planet ${a}`, tagline: `A whole world of ${a.toLowerCase()}.` }),
];

// Hebrew attaches "the" (ה) to the noun, so English templates read wrong; these are written natively.
const HEBREW_PATTERNS: Pattern[] = [
  (a, b) => ({ name: `${a} ${b}`, tagline: `${a} ו${b}, פרק אחרי פרק.` }),
  (a) => ({ name: `עולם ה${a}`, tagline: `כל מה שמעניין ב${a}.` }),
  (a) => ({ name: `מעבדת ה${a}`, tagline: `כאן ${a} הופך למרתק.` }),
  (_a, b) => ({ name: `מועדון ה${b}`, tagline: `${b} — ביחד, כל שבוע.` }),
  (a) => ({ name: `${a} בקטנה`, tagline: `${a} בגובה העיניים.` }),
];

function titleCase(word: string): string {
  return word.charAt(0).toLocaleUpperCase() + word.slice(1).toLocaleLowerCase();
}

/** Deterministic, offline name ideas from the idea's most distinctive words — used only without a real LLM. */
export function keywordNameSuggestions(prompt: string, exclude: string[] = []): NameSuggestion[] {
  const hebrew = /\p{Script=Hebrew}/u.test(prompt);
  const words = [...new Set((prompt.match(/\p{L}{3,}/gu) ?? []).map((w) => w.toLowerCase()))].filter((w) => !GENERIC_WORDS.has(w));
  const keywords = (words.length ? words : hebrew ? ["ניצוץ", "סטודיו"] : ["spark", "studio"]).map(titleCase);
  const patterns = hebrew ? HEBREW_PATTERNS : ENGLISH_PATTERNS;
  const taken = new Set(exclude.map((n) => n.toLowerCase()));
  const out: NameSuggestion[] = [];

  for (let i = 0; out.length < 5 && i < patterns.length * keywords.length; i++) {
    const a = keywords[i % keywords.length]!;
    const b = keywords[(i + 1) % keywords.length]!;
    const suggestion = patterns[i % patterns.length]!(a, a === b ? keywords[0]! : b);
    if (suggestion.name.length > 40 || taken.has(suggestion.name.toLowerCase())) continue;
    taken.add(suggestion.name.toLowerCase());
    out.push(suggestion);
  }
  return out;
}

async function replaceChannelLogo(channelId: string, data: { storageKey: string; url: string; provider: string; generationPrompt?: string; cost?: number }) {
  // A channel keeps exactly one logo; the wizard's discarded drafts are dropped rather than left
  // behind as stray LOGO assets (assembly overlays whichever LOGO it finds).
  await prisma.asset.deleteMany({ where: { channelId, type: "LOGO" } });
  const asset = await prisma.asset.create({
    data: {
      channelId,
      type: "LOGO",
      status: "READY",
      provider: data.provider,
      storageKey: data.storageKey,
      url: data.url,
      width: LOGO_SIZE,
      height: LOGO_SIZE,
      mimeType: "image/png",
      generationPrompt: data.generationPrompt,
      cost: data.cost ?? 0,
    },
  });
  await prisma.channel.update({ where: { id: channelId }, data: { avatarAssetId: asset.id } });
  return asset;
}

let logoProvider: OpenAIImageProvider | null | undefined;

/** A dedicated provider when LOGO_IMAGE_PROVIDER asks for real logos, else null (use the router). */
function dedicatedLogoProvider(): OpenAIImageProvider | null {
  if (logoProvider === undefined) {
    logoProvider = env.LOGO_IMAGE_PROVIDER === "openai" && env.IMAGE_API_KEY ? new OpenAIImageProvider(env.IMAGE_API_KEY, providerRouter.storage, env.IMAGE_MODEL, env.IMAGE_QUALITY) : null;
  }
  return logoProvider;
}

async function generateLogoImage(request: ImageGenerationRequest): Promise<{ provider: string; result: { storageKey?: string; url?: string } }> {
  // "mock" forces the monogram even when IMAGE_PROVIDER is real.
  if (env.LOGO_IMAGE_PROVIDER === "mock") return { provider: "mock-image", result: {} };
  const dedicated = dedicatedLogoProvider();
  if (!dedicated) return providerRouter.generateImage(request);
  try {
    return { provider: dedicated.name, result: await dedicated.generateImage(request) };
  } catch {
    // Not recorded as usage, so a failed attempt doesn't use up one of the three designs.
    throw new HttpError(502, "The logo couldn't be generated right now. Try again or upload your own.");
  }
}

export async function logoDraftsLeft(channelId: string): Promise<number> {
  const used = await prisma.usageEvent.count({ where: { channelId, operation: "generateLogoDraft" } });
  return Math.max(0, MAX_LOGO_DRAFTS_PER_CHANNEL - used);
}

export async function generateLogoDraft(channel: { id: string; userId: string; name: string; draftPrompt: string | null }) {
  const drafts = await prisma.usageEvent.count({ where: { channelId: channel.id, operation: "generateLogoDraft" } });
  if (drafts >= MAX_LOGO_DRAFTS_PER_CHANNEL) {
    throw new HttpError(429, "You've used all 3 logo designs for this channel. Keep one of them or upload your own.");
  }
  const today = await prisma.usageEvent.count({
    where: { userId: channel.userId, operation: "generateLogoDraft", createdAt: { gte: new Date(Date.now() - 24 * 60 * 60 * 1000) } },
  });
  if (today >= MAX_LOGO_DRAFTS_PER_USER_PER_DAY) {
    throw new HttpError(429, "You've reached today's limit for logo designs. Upload your own or try again tomorrow.");
  }

  const stamp = Date.now().toString(36);
  const prompt =
    `A professional logo for a YouTube channel named "${channel.name}". The channel: ${channel.draftPrompt ?? channel.name}. ` +
    `A bold, simple, flat vector emblem or mascot, centered on a clean solid background, crisp edges and strong contrast, ` +
    `instantly readable when shown as a small circular avatar. If it includes lettering, spell "${channel.name}" exactly.`;
  const routed = await generateLogoImage({
    prompt,
    negativePrompt: "photorealistic photo, cluttered background, tiny unreadable text, misspelled text, watermark, multiple logos",
    width: LOGO_SIZE,
    height: LOGO_SIZE,
    idempotencyKey: `logo-draft-${channel.id}-${stamp}`,
  });

  let { storageKey, url } = routed.result;
  if (routed.provider !== "openai" && isMockProvider("image", routed.provider)) {
    const png = await generateMonogramLogoPng(channel.name, drafts);
    ({ key: storageKey, url } = await providerRouter.storage.upload({ key: `logos/${channel.id}/${stamp}.png`, body: png, contentType: "image/png" }));
  }
  if (!storageKey || !url) throw new HttpError(502, "Logo generation returned no image. Please try again.");

  const { costUsd } = await usageRecorder.record({ userId: channel.userId, channelId: channel.id, provider: routed.provider, operation: "generateLogoDraft", generatedImages: 1 });
  const logo = await replaceChannelLogo(channel.id, { storageKey, url, provider: routed.provider, generationPrompt: prompt, cost: costUsd });
  return { logo, draftsLeft: Math.max(0, MAX_LOGO_DRAFTS_PER_CHANNEL - drafts - 1) };
}

const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;

export async function saveUploadedLogo(channelId: string, dataUrl: string) {
  const match = dataUrl.match(/^data:image\/(png|jpeg|webp|gif);base64,(.+)$/);
  if (!match) throw new HttpError(400, "Upload a PNG, JPG, WebP or GIF image.");
  const input = Buffer.from(match[2]!, "base64");
  if (input.byteLength > MAX_UPLOAD_BYTES) throw new HttpError(413, "The image is larger than 5 MB.");

  let png: Buffer;
  try {
    png = await normalizeLogoImage(input);
  } catch {
    throw new HttpError(400, "That file couldn't be read as an image.");
  }
  const { key, url } = await providerRouter.storage.upload({ key: `logos/${channelId}/upload-${Date.now().toString(36)}.png`, body: png, contentType: "image/png" });
  return replaceChannelLogo(channelId, { storageKey: key, url, provider: "upload" });
}

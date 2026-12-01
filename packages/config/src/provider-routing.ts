import { env } from "./env.js";

export type ProviderCategory = "llm" | "image" | "video" | "voice" | "music" | "publishing" | "storage" | "billing";

export interface ProviderRouteConfig {
  /** Logical operation this route applies to, e.g. "generateImage", "generateVideo:kids-animation" */
  category: ProviderCategory;
  /** Ordered by priority; router tries [0], then falls back down the list on failure. */
  chain: string[];
  enabled: boolean;
}

/**
 * Static default routing table. In production this is expected to be
 * overridden/extended from the `ProviderConfig` DB table (see
 * packages/database) so admins can change routing without a deploy — this
 * file only supplies the bootstrap defaults used when the DB table is empty
 * and the fallback used by workers that can't reach the DB.
 */
export function getDefaultProviderRouting(): ProviderRouteConfig[] {
  return (["llm", "image", "video", "voice", "music"] as const).map((category) => ({ category, chain: withElevenLabs(category, [selectedProvider(category)]), enabled: true }));
}

/**
 * With an ElevenLabs key, ElevenLabs leads the voice chain and the selected provider stays
 * behind it: ElevenLabs only takes its languages (ELEVENLABS_LANGUAGES), so everything else,
 * and any ElevenLabs failure, goes to the selected provider.
 */
function withElevenLabs(category: string, chain: string[]): string[] {
  if (category !== "voice" || !env.ELEVENLABS_API_KEY || chain.includes("elevenlabs")) return chain;
  return ["elevenlabs", ...chain];
}

const MOCK_NAMES = { llm: "mock-llm", image: "mock-image", video: "mock-video", voice: "mock-voice", music: "mock-music" } as const;
type GenerationCategory = keyof typeof MOCK_NAMES;

/** The provider .env selects for a category ("openai", "replicate", … or that category's mock). */
export function selectedProvider(category: GenerationCategory): string {
  const selected = { llm: env.LLM_PROVIDER, image: env.IMAGE_PROVIDER, video: env.VIDEO_PROVIDER, voice: env.VOICE_PROVIDER, music: env.MUSIC_PROVIDER }[category];
  return selected === "mock" ? MOCK_NAMES[category] : selected;
}

/**
 * Applies .env's provider selection to an admin-configured chain (ProviderConfig rows):
 * with a real provider selected, mocks are dropped — a failed real call must surface as
 * an error, never quietly become placeholder content — and the selected provider leads
 * if the table doesn't list it.
 */
export function enforceSelectedProvider(category: string, chain: string[]): string[] {
  if (!(category in MOCK_NAMES)) return chain;
  const selected = selectedProvider(category as GenerationCategory);
  if (selected.startsWith("mock-")) return withElevenLabs(category, chain.length > 0 ? chain : [selected]);
  const real = chain.filter((name) => !name.startsWith("mock-"));
  return withElevenLabs(category, real.includes(selected) ? real : [selected, ...real]);
}

/** True when any generation category uses a paid provider, i.e. user actions cost real money. */
export function realProvidersEnabled(): boolean {
  return (Object.keys(MOCK_NAMES) as GenerationCategory[]).some((category) => !selectedProvider(category).startsWith("mock-"));
}

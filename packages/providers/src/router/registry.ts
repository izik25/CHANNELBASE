import { env, getDefaultProviderRouting } from "@channelbase/config";
import { createLogger } from "@channelbase/logger";
import { AnthropicLLMProvider } from "../llm/anthropic.js";
import { MockLLMProvider } from "../llm/mock.js";
import { OpenAILLMProvider } from "../llm/openai.js";
import { MockImageProvider } from "../image/mock.js";
import { OpenAIImageProvider } from "../image/openai.js";
import { MockVideoProvider } from "../video/mock.js";
import { RunwayVideoProvider } from "../video/runway.js";
import { ReplicateVideoProvider } from "../video/replicate.js";
import { ReplicateMusicProvider } from "../music/replicate.js";
import { OpenAIVoiceProvider } from "../voice/openai.js";
import { MockVoiceProvider } from "../voice/mock.js";
import { ElevenLabsVoiceProvider } from "../voice/elevenlabs.js";
import { MockMusicProvider } from "../music/mock.js";
import { MockYouTubePublishingProvider } from "../publishing/mock-youtube.js";
import { YouTubePublishingProvider } from "../publishing/youtube.js";
import { FacebookPublishingProvider, InstagramPublishingProvider, TikTokPublishingProvider } from "../publishing/stubs.js";
import { MockBillingProvider } from "../billing/mock.js";
import { StripeBillingProvider } from "../billing/stripe.js";
import { PayPlusBillingProvider } from "../billing/payplus.js";
import { createStorageProvider } from "../storage/factory.js";
import type { StorageProvider } from "../interfaces.js";
import { ProviderRouter, type ChainResolver, type ProviderRegistry } from "./provider-router.js";

const log = createLogger("provider-registry");

/**
 * Builds every provider adapter this deployment can use. Real adapters are
 * only registered when their credentials are present; mocks are always
 * registered so a chain can always fall back to one. This is the single
 * place that knows every concrete provider class — everything else only
 * ever touches the ProviderRouter / interfaces.
 */
export function buildProviderRegistry(storage: StorageProvider = createStorageProvider()): ProviderRegistry {
  const registry: ProviderRegistry = {
    llm: new Map(),
    image: new Map(),
    video: new Map(),
    voice: new Map(),
    music: new Map(),
    publishing: new Map(),
    storage,
    billing: createBillingProvider(),
  };

  // Real providers are only built when selected, and a selected provider without its key
  // fails startup: a silent fallback to a mock would hand users placeholder videos.
  const keys = providerKeys();

  // LLM
  registry.llm.set("mock-llm", new MockLLMProvider());
  if (env.LLM_PROVIDER === "anthropic") registry.llm.set("anthropic", new AnthropicLLMProvider(required(keys.llm, "LLM_API_KEY"), env.LLM_MODEL ?? "claude-sonnet-4-5"));
  if (env.LLM_PROVIDER === "openai") registry.llm.set("openai", new OpenAILLMProvider(required(keys.llm, "LLM_API_KEY or OPENAI_API_KEY"), env.LLM_MODEL ?? "gpt-5.5", env.LLM_REASONING_EFFORT));

  // Image
  registry.image.set("mock-image", new MockImageProvider(storage));
  if (env.IMAGE_PROVIDER === "openai") registry.image.set("openai", new OpenAIImageProvider(required(keys.image, "IMAGE_API_KEY or OPENAI_API_KEY"), storage, env.IMAGE_MODEL, env.IMAGE_QUALITY));

  // Video
  registry.video.set("mock-video", new MockVideoProvider(storage));
  if (env.VIDEO_PROVIDER === "replicate") registry.video.set("replicate", new ReplicateVideoProvider(required(keys.video, "VIDEO_API_KEY or REPLICATE_API_TOKEN"), storage, env.VIDEO_MODEL ?? "bytedance/seedance-2.5", env.VIDEO_MAX_CLIP_SECONDS));
  if (env.VIDEO_PROVIDER === "runway") registry.video.set("runway", new RunwayVideoProvider(required(keys.video, "VIDEO_API_KEY"), storage, env.VIDEO_MODEL ?? "gen4_turbo"));

  // Voice
  registry.voice.set("mock-voice", new MockVoiceProvider(storage));
  if (env.VOICE_PROVIDER === "openai") registry.voice.set("openai", new OpenAIVoiceProvider(required(keys.voice, "VOICE_API_KEY or OPENAI_API_KEY"), storage, env.VOICE_MODEL ?? "gpt-4o-mini-tts"));
  const elevenLabsKey = env.ELEVENLABS_API_KEY || (env.VOICE_PROVIDER === "elevenlabs" ? required(keys.voice, "VOICE_API_KEY") : undefined);
  if (elevenLabsKey) {
    registry.voice.set(
      "elevenlabs",
      new ElevenLabsVoiceProvider(elevenLabsKey, storage, {
        // With ELEVENLABS_API_KEY it leads only for its languages; as the selected provider it voices everything.
        model: env.ELEVENLABS_API_KEY ? env.ELEVENLABS_MODEL : (env.VOICE_MODEL ?? env.ELEVENLABS_MODEL),
        languages: env.VOICE_PROVIDER === "elevenlabs" ? null : env.ELEVENLABS_LANGUAGES.split(",").map((l) => l.trim().toLowerCase()).filter(Boolean),
        voices: { woman: env.ELEVENLABS_VOICE_WOMAN, man: env.ELEVENLABS_VOICE_MAN, girl: env.ELEVENLABS_VOICE_GIRL, boy: env.ELEVENLABS_VOICE_BOY },
      }),
    );
  }

  // Music
  registry.music.set("mock-music", new MockMusicProvider(storage));
  if (env.MUSIC_PROVIDER === "replicate") registry.music.set("replicate", new ReplicateMusicProvider(required(keys.music, "MUSIC_API_KEY or REPLICATE_API_TOKEN"), storage, env.MUSIC_MODEL ?? "meta/musicgen"));

  // Publishing
  registry.publishing.set("mock-youtube", new MockYouTubePublishingProvider());
  registry.publishing.set("tiktok", new TikTokPublishingProvider());
  registry.publishing.set("instagram", new InstagramPublishingProvider());
  registry.publishing.set("facebook", new FacebookPublishingProvider());
  if (env.YOUTUBE_CLIENT_ID && env.YOUTUBE_CLIENT_SECRET) {
    try {
      registry.publishing.set(
        "youtube",
        new YouTubePublishingProvider(env.YOUTUBE_CLIENT_ID, env.YOUTUBE_CLIENT_SECRET, env.YOUTUBE_REDIRECT_URI ?? "", storage),
      );
    } catch (err) {
      log.warn({ err }, "failed to construct YouTube provider, publishing will use mock-youtube");
    }
  }

  return registry;
}

/** Default chain resolver — static config from packages/config. Pass a DB-backed resolver from apps/api|worker to allow admin overrides. */
export function defaultChainResolver(): ChainResolver {
  const routes = getDefaultProviderRouting();
  return (category) => {
    const route = routes.find((r) => r.category === category);
    return route?.chain ?? [];
  };
}

export function createDefaultProviderRouter(storage?: StorageProvider): ProviderRouter {
  return new ProviderRouter(buildProviderRegistry(storage), defaultChainResolver());
}

/** Each category's key: its own *_API_KEY, else the vendor-wide key. */
function providerKeys() {
  const vendorKey = (provider: string) => (provider === "openai" ? env.OPENAI_API_KEY : provider === "replicate" ? env.REPLICATE_API_TOKEN : undefined);
  return {
    llm: env.LLM_API_KEY || vendorKey(env.LLM_PROVIDER),
    image: env.IMAGE_API_KEY || vendorKey(env.IMAGE_PROVIDER),
    video: env.VIDEO_API_KEY || vendorKey(env.VIDEO_PROVIDER),
    voice: env.VOICE_API_KEY || vendorKey(env.VOICE_PROVIDER),
    music: env.MUSIC_API_KEY || vendorKey(env.MUSIC_PROVIDER),
  };
}

function required(key: string | undefined, name: string): string {
  if (!key) throw new Error(`A real provider is selected but ${name} is not set. Set the key, or select the mock provider for local development.`);
  return key;
}

function createBillingProvider() {
  if (env.BILLING_PROVIDER === "payplus") {
    const { PAYPLUS_API_KEY, PAYPLUS_SECRET_KEY, PAYPLUS_PAYMENT_PAGE_UID, PAYPLUS_TERMINAL_UID } = env;
    // Unlike the generation providers there's no silent mock fallback: mock checkout grants
    // plans for free, so a half-configured PayPlus must fail loudly at startup instead.
    if (!PAYPLUS_API_KEY || !PAYPLUS_SECRET_KEY || !PAYPLUS_PAYMENT_PAGE_UID || !PAYPLUS_TERMINAL_UID) {
      throw new Error("BILLING_PROVIDER=payplus requires PAYPLUS_API_KEY, PAYPLUS_SECRET_KEY, PAYPLUS_PAYMENT_PAGE_UID and PAYPLUS_TERMINAL_UID.");
    }
    return new PayPlusBillingProvider({
      environment: env.PAYPLUS_ENV,
      apiKey: PAYPLUS_API_KEY,
      secretKey: PAYPLUS_SECRET_KEY,
      paymentPageUid: PAYPLUS_PAYMENT_PAGE_UID,
      terminalUid: PAYPLUS_TERMINAL_UID,
    });
  }
  if (env.BILLING_PROVIDER === "stripe" && env.STRIPE_SECRET_KEY) {
    return new StripeBillingProvider(env.STRIPE_SECRET_KEY, env.STRIPE_WEBHOOK_SECRET);
  }
  return new MockBillingProvider();
}

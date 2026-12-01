import { z } from "zod";

/**
 * Every variable here is optional at the schema level on purpose: the product
 * principle is "the app must continue to function using a MOCK PROVIDER" when
 * a credential is missing. Required-ness is enforced at the call site (e.g. the
 * real Anthropic adapter refuses to construct itself without LLM_API_KEY), not
 * globally at boot.
 */

/**
 * `z.coerce.boolean()` is a footgun for env vars: it just runs `Boolean(value)`,
 * and `Boolean("false")` is `true` because it's a non-empty string. This parses
 * the actual text of common truthy/falsy env var conventions instead.
 */
function booleanFromEnv(defaultValue: boolean) {
  return z
    .string()
    .optional()
    .transform((v) => (v === undefined ? defaultValue : ["true", "1", "yes", "on"].includes(v.toLowerCase())));
}
const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  APP_URL: z.string().default("http://localhost:3000"),
  API_URL: z.string().default("http://localhost:4000"),
  API_PORT: z.coerce.number().default(4000),
  WEB_PORT: z.coerce.number().default(3000),

  JWT_SECRET: z.string().min(16).default("dev-jwt-secret-change-me-please-32chars-min"),
  ENCRYPTION_KEY: z.string().min(16).default("dev-encryption-key-change-me-32bytes!!"),

  DATABASE_URL: z.string().default("postgresql://channelbase:channelbase@localhost:5432/channelbase?schema=public"),
  REDIS_URL: z.string().default("redis://localhost:6379"),

  STORAGE_DRIVER: z.enum(["local", "s3"]).default("local"),
  LOCAL_STORAGE_PATH: z.string().default("./storage/local"),
  S3_ENDPOINT: z.string().optional(),
  S3_REGION: z.string().default("us-east-1"),
  S3_BUCKET: z.string().optional(),
  S3_ACCESS_KEY: z.string().optional(),
  S3_SECRET_KEY: z.string().optional(),
  S3_FORCE_PATH_STYLE: booleanFromEnv(true),
  S3_PUBLIC_BASE_URL: z.string().optional(),

  // One key per vendor; the per-category *_API_KEY below overrides it when set.
  OPENAI_API_KEY: z.string().optional(),
  REPLICATE_API_TOKEN: z.string().optional(),

  LLM_PROVIDER: z.enum(["anthropic", "openai", "mock"]).default("mock"),
  LLM_API_KEY: z.string().optional(),
  // Unset = the provider's default (see packages/providers/src/router/registry.ts).
  LLM_MODEL: z.string().optional(),
  // How hard reasoning models (gpt-5.x) think before writing; higher = better scripts, slower.
  LLM_REASONING_EFFORT: z.enum(["minimal", "low", "medium", "high"]).default("medium"),

  IMAGE_PROVIDER: z.enum(["openai", "stability", "mock"]).default("mock"),
  IMAGE_API_KEY: z.string().optional(),
  // gpt-image-1 was retired for this account (2026-11); gpt-image-2 is the current model.
  IMAGE_MODEL: z.string().default("gpt-image-2"),
  IMAGE_QUALITY: z.enum(["low", "medium", "high"]).default("high"),
  // Overrides IMAGE_PROVIDER for the wizard's logo drafts only (reusing IMAGE_API_KEY), so real
  // logos can be on while character art, thumbnails and shots stay on the mock provider.
  LOGO_IMAGE_PROVIDER: z.enum(["openai", "mock"]).optional(),

  VIDEO_PROVIDER: z.enum(["replicate", "runway", "mock"]).default("mock"),
  VIDEO_API_KEY: z.string().optional(),
  VIDEO_MODEL: z.string().optional(),
  // Each scene's clip matches its narration up to this length; longer scenes loop the clip.
  // Video is billed per generated second, so this is the main cost lever.
  VIDEO_MAX_CLIP_SECONDS: z.coerce.number().int().min(4).max(30).default(15),

  VOICE_PROVIDER: z.enum(["openai", "elevenlabs", "mock"]).default("mock"),
  VOICE_API_KEY: z.string().optional(),
  VOICE_MODEL: z.string().optional(),
  // ElevenLabs as the lead voice for the languages below, with VOICE_PROVIDER as the fallback
  // (and the voice for every other language). Set the key to turn it on.
  ELEVENLABS_API_KEY: z.string().optional(),
  ELEVENLABS_MODEL: z.string().default("eleven_multilingual_v2"),
  // Comma-separated ISO 639-1 codes ElevenLabs voices; e.g. "en" or "en,fr,ru".
  ELEVENLABS_LANGUAGES: z.string().default("en"),
  // Voice ids from your ElevenLabs account/library; woman and man have built-in defaults.
  // Without a girl/boy voice, child narrators fall back to VOICE_PROVIDER.
  ELEVENLABS_VOICE_WOMAN: z.string().optional(),
  ELEVENLABS_VOICE_MAN: z.string().optional(),
  ELEVENLABS_VOICE_GIRL: z.string().optional(),
  ELEVENLABS_VOICE_BOY: z.string().optional(),

  MUSIC_PROVIDER: z.enum(["replicate", "mock"]).default("mock"),
  MUSIC_API_KEY: z.string().optional(),
  MUSIC_MODEL: z.string().optional(),

  YOUTUBE_CLIENT_ID: z.string().optional(),
  YOUTUBE_CLIENT_SECRET: z.string().optional(),
  YOUTUBE_REDIRECT_URI: z.string().optional(),

  TIKTOK_CLIENT_ID: z.string().optional(),
  TIKTOK_CLIENT_SECRET: z.string().optional(),
  INSTAGRAM_CLIENT_ID: z.string().optional(),
  INSTAGRAM_CLIENT_SECRET: z.string().optional(),
  FACEBOOK_CLIENT_ID: z.string().optional(),
  FACEBOOK_CLIENT_SECRET: z.string().optional(),

  BILLING_PROVIDER: z.enum(["payplus", "stripe", "mock"]).default("mock"),
  // In production, mock checkout would hand out plans (and real AI spend) for free, so it
  // only works for admins unless this is explicitly turned on.
  ALLOW_MOCK_BILLING: booleanFromEnv(false),
  STRIPE_SECRET_KEY: z.string().optional(),
  STRIPE_WEBHOOK_SECRET: z.string().optional(),
  PAYPLUS_ENV: z.enum(["staging", "production"]).default("staging"),
  PAYPLUS_API_KEY: z.string().optional(),
  PAYPLUS_SECRET_KEY: z.string().optional(),
  PAYPLUS_PAYMENT_PAGE_UID: z.string().optional(),
  PAYPLUS_TERMINAL_UID: z.string().optional(),

  // Meta Conversions API (server side of the Meta Pixel). Events are only sent for visitors who
  // allowed advertising cookies; nothing is sent while either value is empty.
  NEXT_PUBLIC_META_PIXEL_ID: z.string().optional(),
  META_CAPI_ACCESS_TOKEN: z.string().optional(),
  META_CAPI_TEST_EVENT_CODE: z.string().optional(),
  META_GRAPH_API_VERSION: z.string().default("v23.0"),

  // Transactional email (password reset) through Resend. Without a key, no email is sent and the
  // web app hides "Forgot password?".
  RESEND_API_KEY: z.string().optional(),
  EMAIL_FROM: z.string().default("ChannelBase <noreply@channelbase.online>"),

  GOOGLE_CLIENT_ID: z.string().optional(),
  GOOGLE_CLIENT_SECRET: z.string().optional(),

  // Emergency stop for the autopilot scheduler (worker). Channels keep their mode; nothing new is
  // started, retried or published automatically while this is true.
  AUTOPILOT_PAUSED: booleanFromEnv(false),

  FEATURE_YOUTUBE_PUBLISHING: booleanFromEnv(false),
  FEATURE_ANALYTICS: booleanFromEnv(true),
  FEATURE_REAL_VIDEO_GENERATION: booleanFromEnv(false),
  FEATURE_REAL_IMAGE_GENERATION: booleanFromEnv(false),

  LOG_LEVEL: z.string().default("info"),
});

/** The dev fallbacks above are public (they're in this repo); production must never sign or encrypt with them. */
const DEV_SECRET_DEFAULTS = new Set(["dev-jwt-secret-change-me-please-32chars-min", "dev-encryption-key-change-me-32bytes!!"]);

const productionSafeEnvSchema = envSchema.superRefine((value, ctx) => {
  if (value.NODE_ENV !== "production") return;
  for (const key of ["JWT_SECRET", "ENCRYPTION_KEY"] as const) {
    const secret = value[key];
    if (DEV_SECRET_DEFAULTS.has(secret) || secret.length < 32 || /change[-_]?me/i.test(secret)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: [key], message: `${key} must be set to a random value of at least 32 characters in production (openssl rand -hex 32).` });
    }
  }
});

export type Env = z.infer<typeof envSchema>;

let cached: Env | undefined;

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  if (cached) return cached;
  const parsed = productionSafeEnvSchema.safeParse(source);
  if (!parsed.success) {
    throw new Error(`Invalid environment configuration: ${parsed.error.message}`);
  }
  cached = parsed.data;
  return cached;
}

export const env = loadEnv();

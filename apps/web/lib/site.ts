/** Server-only helpers for public URLs and settings read at request time. */

/** The canonical public address. PUBLIC_SITE_URL overrides it (e.g. on a staging copy). */
export function siteUrl(): string {
  return (runtimeEnv("PUBLIC_SITE_URL") ?? "https://channelbase.online").replace(/\/+$/, "");
}

/**
 * A setting from the web container's environment, read when the page renders. The key is
 * looked up dynamically on purpose: Next.js inlines `process.env.NEXT_PUBLIC_X` at build time,
 * which would freeze tracking IDs and demo URLs into the image.
 */
export function runtimeEnv(name: string): string | undefined {
  const value = process.env[name];
  return value && value.trim() ? value.trim() : undefined;
}

export const SUPPORT_EMAIL = "support@channelbase.online";

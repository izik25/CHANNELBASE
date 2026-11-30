import { cache } from "react";
import { cookies, headers } from "next/headers";
import { DEFAULT_LOCALE, LOCALE_COOKIE, isLocale, type Locale } from "./config";

/**
 * Where a visitor's country points, when the browser language alone doesn't decide it.
 * Ukraine is deliberately not mapped to Russian.
 */
const COUNTRY_LOCALE: Record<string, Locale> = {
  IL: "he",
  RU: "ru",
  BY: "ru",
  KZ: "ru",
  KG: "ru",
  FR: "fr",
  MC: "fr",
  LU: "fr",
  SN: "fr",
  CI: "fr",
  CM: "fr",
  ML: "fr",
  BF: "fr",
  NE: "fr",
  TG: "fr",
  BJ: "fr",
  GA: "fr",
  CG: "fr",
  CD: "fr",
  GN: "fr",
  MG: "fr",
  HT: "fr",
  SA: "ar",
  AE: "ar",
  EG: "ar",
  JO: "ar",
  LB: "ar",
  SY: "ar",
  IQ: "ar",
  KW: "ar",
  QA: "ar",
  BH: "ar",
  OM: "ar",
  YE: "ar",
  PS: "ar",
  LY: "ar",
  TN: "ar",
  DZ: "ar",
  MA: "ar",
  SD: "ar",
  MR: "ar",
};

/** Supported languages from an Accept-Language header, most preferred first. */
export function parseAcceptLanguage(header: string | null): Locale[] {
  if (!header) return [];
  const ranked = header
    .split(",")
    .map((part, index) => {
      const [tag, ...params] = part.trim().split(";");
      const q = params.map((p) => p.trim()).find((p) => p.startsWith("q="));
      return { base: tag.toLowerCase().split("-")[0], q: q ? Number(q.slice(2)) || 0 : 1, index };
    })
    .filter((entry) => entry.base && entry.q > 0)
    .sort((a, b) => b.q - a.q || a.index - b.index);
  const result: Locale[] = [];
  for (const { base } of ranked) {
    const locale = base === "iw" ? "he" : base; // "iw" is the legacy code for Hebrew
    if (isLocale(locale) && !result.includes(locale)) result.push(locale);
  }
  return result;
}

/**
 * Browser language first, unless it is only English: lots of people in Israel, the Arab world
 * and elsewhere run an English browser, so then the country (from the IP) decides.
 */
export function chooseLocale(acceptLanguage: string | null, country: string | null): Locale {
  const preferred = parseAcceptLanguage(acceptLanguage)[0];
  if (preferred && preferred !== "en") return preferred;
  const fromCountry = country ? COUNTRY_LOCALE[country.toUpperCase()] : undefined;
  return fromCountry ?? preferred ?? DEFAULT_LOCALE;
}

function clientIp(h: Headers): string | null {
  // Caddy sets X-Forwarded-For to the real client address (it replaces untrusted values).
  const forwarded = h.get("x-forwarded-for")?.split(",")[0]?.trim();
  const ip = forwarded || h.get("x-real-ip")?.trim() || null;
  // Only plain IPv4/IPv6 text reaches the IP parser (its library has slow paths on crafted input).
  return ip && ip.length <= 45 && /^[0-9a-fA-F:.]+$/.test(ip) ? ip : null;
}

async function countryOf(h: Headers): Promise<string | null> {
  // A CDN in front of the site would already know; no lookup needed then.
  const fromEdge = h.get("cf-ipcountry") ?? h.get("x-vercel-ip-country") ?? h.get("x-country-code");
  if (fromEdge && /^[A-Za-z]{2}$/.test(fromEdge)) return fromEdge.toUpperCase();
  const ip = clientIp(h);
  if (!ip) return null;
  try {
    // Local MaxMind GeoLite2 country data, loaded into memory on first use. No network call.
    const { default: geoip } = await import("geoip-country");
    return geoip.lookup(ip.replace(/^::ffff:/, ""))?.country ?? null;
  } catch {
    return null;
  }
}

/**
 * The language for this request. `detected` is true when there was no cookie yet, so the client
 * stores the result and later requests skip the lookup.
 */
export const getRequestLocale = cache(async (): Promise<{ locale: Locale; detected: boolean }> => {
  const cookieValue = (await cookies()).get(LOCALE_COOKIE)?.value;
  if (isLocale(cookieValue)) return { locale: cookieValue, detected: false };
  const h = await headers();
  const locale = chooseLocale(h.get("accept-language"), await countryOf(h));
  return { locale, detected: true };
});

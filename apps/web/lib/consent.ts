/**
 * Cookie consent, shared by the server (to render the banner only for undecided visitors) and
 * the browser. The choice itself is stored in a strictly necessary first-party cookie.
 */
export const CONSENT_COOKIE = "cb_consent";
/** About six months; the banner asks again after that. */
export const CONSENT_COOKIE_MAX_AGE = 60 * 60 * 24 * 180;
/** Bump to ask everyone again (e.g. a new tracker category). */
const CONSENT_VERSION = 1;

export interface ConsentChoice {
  analytics: boolean;
  advertising: boolean;
}

/** `null` = the visitor hasn't chosen yet, so nothing optional may load. */
export function parseConsent(raw: string | undefined | null): ConsentChoice | null {
  if (!raw) return null;
  // Format: "1.a1.m0" — version, analytics, advertising ("m" for marketing).
  const match = /^(\d+)\.a([01])\.m([01])$/.exec(decodeURIComponent(raw));
  if (!match || Number(match[1]) !== CONSENT_VERSION) return null;
  return { analytics: match[2] === "1", advertising: match[3] === "1" };
}

export function serializeConsent(choice: ConsentChoice): string {
  return `${CONSENT_VERSION}.a${choice.analytics ? 1 : 0}.m${choice.advertising ? 1 : 0}`;
}

export function readConsentCookie(): ConsentChoice | null {
  if (typeof document === "undefined") return null;
  const entry = document.cookie.split("; ").find((c) => c.startsWith(`${CONSENT_COOKIE}=`));
  return parseConsent(entry?.slice(CONSENT_COOKIE.length + 1));
}

export function writeConsentCookie(choice: ConsentChoice) {
  const secure = window.location.protocol === "https:" ? "; secure" : "";
  document.cookie = `${CONSENT_COOKIE}=${serializeConsent(choice)}; path=/; max-age=${CONSENT_COOKIE_MAX_AGE}; samesite=lax${secure}`;
}

/** Global Privacy Control: treated as an opt-out of advertising "sale/share" (CCPA/CPRA). */
export function hasGlobalPrivacyControl(): boolean {
  return typeof navigator !== "undefined" && (navigator as Navigator & { globalPrivacyControl?: boolean }).globalPrivacyControl === true;
}

/** Shared by the server (detection, <html lang/dir>) and the client (switcher, provider). */
export const LOCALES = ["en", "he", "ru", "ar", "fr"] as const;
export type Locale = (typeof LOCALES)[number];

export const DEFAULT_LOCALE: Locale = "en";

/** Set by the language switcher, and on a visitor's first page view to the detected language. */
export const LOCALE_COOKIE = "cb_locale";
export const LOCALE_COOKIE_MAX_AGE = 60 * 60 * 24 * 365;

const RTL_LOCALES: ReadonlySet<Locale> = new Set(["he", "ar"]);

/** Each language in its own name and script, as the switcher lists them. */
export const LOCALE_NAMES: Record<Locale, string> = {
  en: "English",
  he: "עברית",
  ru: "Русский",
  ar: "العربية",
  fr: "Français",
};

export function isLocale(value: unknown): value is Locale {
  return typeof value === "string" && (LOCALES as readonly string[]).includes(value);
}

export function dirOf(locale: Locale): "rtl" | "ltr" {
  return RTL_LOCALES.has(locale) ? "rtl" : "ltr";
}

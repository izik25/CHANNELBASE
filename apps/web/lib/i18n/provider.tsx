"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { ApiError } from "@/lib/api-client";
import { LEGAL_CONTACT_EMAIL } from "@/lib/legal";
import { LOCALE_COOKIE, LOCALE_COOKIE_MAX_AGE, dirOf, type Locale } from "./config";
import { format, plural, rich, type Plural, type Vars } from "./format";
import type { Dictionary } from "./dictionaries/en";

type EnumKind = keyof Dictionary["enums"];

export interface I18n {
  locale: Locale;
  dir: "rtl" | "ltr";
  /** The active dictionary: `t.landing.pricing`. */
  t: Dictionary;
  /** Fill `{placeholders}`. */
  f: (template: string, vars?: Vars) => string;
  /** Pick a plural form for `n` (available as `{n}`) and fill placeholders. */
  p: (forms: Plural, n: number, vars?: Vars) => string;
  /** Like `f`, with React nodes (links, bold text) as values. */
  rich: (template: string, nodes: Record<string, ReactNode>) => ReactNode;
  /** Label for an API enum value such as an episode status. */
  label: (kind: EnumKind, value: string) => string;
  formatDate: (value: string | Date, options?: Intl.DateTimeFormatOptions) => string;
  /** The API's message in the user's language when we know its error code, else as sent. */
  errorMessage: (err: unknown, fallback?: string) => string;
  setLocale: (locale: Locale) => void;
}

const I18nContext = createContext<I18n | null>(null);

function writeCookie(locale: Locale) {
  document.cookie = `${LOCALE_COOKIE}=${locale}; path=/; max-age=${LOCALE_COOKIE_MAX_AGE}; samesite=lax`;
}

function prettifyEnum(value: string): string {
  const words = value.replace(/_/g, " ").toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export function I18nProvider({
  locale,
  dictionary,
  detected,
  children,
}: {
  locale: Locale;
  dictionary: Dictionary;
  /** No cookie yet: remember the detected language so later requests skip detection. */
  detected: boolean;
  children: ReactNode;
}) {
  const router = useRouter();

  useEffect(() => {
    if (detected) writeCookie(locale);
  }, [detected, locale]);

  const setLocale = useCallback(
    (next: Locale) => {
      writeCookie(next);
      document.documentElement.lang = next;
      document.documentElement.dir = dirOf(next);
      // Re-renders the server layout with the new dictionary; client state (a half-typed idea) survives.
      router.refresh();
    },
    [router],
  );

  const value = useMemo<I18n>(() => {
    const t = dictionary;
    return {
      locale,
      dir: dirOf(locale),
      t,
      f: format,
      p: (forms, n, vars) => plural(locale, forms, n, vars),
      rich,
      label: (kind, value) => t.enums[kind][value] ?? prettifyEnum(value),
      formatDate: (value, options = { year: "numeric", month: "short", day: "numeric" }) =>
        (typeof value === "string" ? new Date(value) : value).toLocaleDateString(locale, options),
      errorMessage: (err, fallback = t.common.somethingWrong) => {
        if (!(err instanceof ApiError)) return err instanceof Error && err.message ? err.message : fallback;
        const code = (err.details as { code?: string } | undefined)?.code;
        switch (code) {
          case "VIDEO_LIMIT_REACHED":
            return t.errors.videoLimitReached;
          case "PAYMENTS_UNAVAILABLE":
            return t.errors.paymentsSoon;
          case "CHANNEL_LIMIT_REACHED":
            return t.errors.channelLimitReached;
          case "PRODUCTION_PAUSED":
            return t.errors.productionPaused;
          case "EMAIL_NOT_VERIFIED":
            return t.verifyEmail.required;
          case "VERIFY_LINK_INVALID":
            return t.verifyEmail.invalidBody;
          case "RESET_LINK_INVALID":
            return t.auth.resetInvalid;
          case "EMAIL_UNAVAILABLE":
            return format(t.auth.resetUnavailable, { email: LEGAL_CONTACT_EMAIL });
          case "SUBSCRIPTION_REQUIRED":
            if (/network/i.test(err.message)) return t.errors.freeBuildUsedOnNetwork;
            if (/first channel/i.test(err.message)) return t.errors.firstChannelFree;
            return t.errors.choosePlanToProduce;
          default:
            return err.message || fallback;
        }
      },
      setLocale,
    };
  }, [locale, dictionary, setLocale]);

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18n {
  const ctx = useContext(I18nContext);
  if (!ctx) throw new Error("useI18n must be used within I18nProvider");
  return ctx;
}

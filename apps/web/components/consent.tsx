"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Cookie } from "lucide-react";
import { configureTracking, trackPageView, type TrackingIds } from "@/lib/analytics";
import { hasGlobalPrivacyControl, writeConsentCookie, type ConsentChoice } from "@/lib/consent";
import { useI18n } from "@/lib/i18n/provider";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { useToast } from "@/components/ui/toast";
import { cn } from "@/lib/utils";

interface ConsentContextValue {
  /** null until the visitor chooses. */
  choice: ConsentChoice | null;
  /** Browser sends Global Privacy Control: advertising stays off whatever the choice says. */
  gpc: boolean;
  save: (choice: ConsentChoice) => void;
  openPreferences: () => void;
  /** "Do Not Sell or Share My Personal Information". */
  optOutOfSale: () => void;
}

const ConsentContext = createContext<ConsentContextValue | null>(null);

export function useConsent(): ConsentContextValue {
  const ctx = useContext(ConsentContext);
  if (!ctx) throw new Error("useConsent must be used within ConsentProvider");
  return ctx;
}

const NONE: ConsentChoice = { analytics: false, advertising: false };

export function ConsentProvider({ initial, ids, children }: { initial: ConsentChoice | null; ids: TrackingIds; children: ReactNode }) {
  const { t } = useI18n();
  const { toast } = useToast();
  const pathname = usePathname();
  const [choice, setChoice] = useState<ConsentChoice | null>(initial);
  const [gpc, setGpc] = useState(false);
  const [prefsOpen, setPrefsOpen] = useState(false);

  useEffect(() => setGpc(hasGlobalPrivacyControl()), []);

  const save = useCallback((next: ConsentChoice) => {
    writeConsentCookie(next);
    setChoice(next);
    setPrefsOpen(false);
  }, []);

  const effective = useMemo<ConsentChoice>(() => {
    const base = choice ?? NONE;
    return gpc ? { ...base, advertising: false } : base;
  }, [choice, gpc]);

  // Hands the visitor's choice to the tracking module, which loads (or stops) GA4 / the Pixel.
  useEffect(() => {
    configureTracking({ ...ids, consent: effective });
  }, [ids, effective]);

  // One page view per navigation, plus one for the current page right after consent is given.
  useEffect(() => {
    if (pathname) trackPageView(pathname);
  }, [pathname, effective]);

  const optOutOfSale = useCallback(() => {
    save({ analytics: choice?.analytics ?? false, advertising: false });
    toast({ title: t.consent.optedOut, description: t.consent.optedOutDesc, variant: "success" });
  }, [choice, save, toast, t]);

  const value = useMemo<ConsentContextValue>(
    () => ({ choice, gpc, save, openPreferences: () => setPrefsOpen(true), optOutOfSale }),
    [choice, gpc, save, optOutOfSale],
  );

  return (
    <ConsentContext.Provider value={value}>
      {children}
      {choice === null && !prefsOpen && <CookieBanner />}
      <CookiePreferences open={prefsOpen} onOpenChange={setPrefsOpen} />
    </ConsentContext.Provider>
  );
}

function CookieBanner() {
  const { t, rich } = useI18n();
  const { save, openPreferences } = useConsent();
  return (
    <section
      aria-labelledby="cookie-banner-title"
      className="fixed inset-x-0 bottom-0 z-50 border-t border-border bg-card/95 shadow-[0_-8px_30px_rgba(0,0,0,0.08)] backdrop-blur"
    >
      <div className="container flex flex-col gap-4 py-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex gap-3">
          <Cookie className="mt-0.5 hidden h-5 w-5 shrink-0 text-primary sm:block" aria-hidden />
          <div>
            <h2 id="cookie-banner-title" className="text-sm font-semibold">
              {t.consent.title}
            </h2>
            <p className="mt-1 max-w-3xl text-sm text-muted-foreground">
              {rich(t.consent.body, {
                privacy: (
                  <Link href="/privacy" className="font-medium text-primary hover:underline">
                    {t.legal.privacyPolicy}
                  </Link>
                ),
              })}
            </p>
          </div>
        </div>
        {/* Reject is exactly as prominent and as easy as accept. */}
        <div className="flex shrink-0 flex-wrap gap-2">
          <Button size="sm" variant="ghost" onClick={openPreferences}>
            {t.consent.manage}
          </Button>
          <Button size="sm" variant="outline" onClick={() => save(NONE)}>
            {t.consent.rejectAll}
          </Button>
          <Button size="sm" variant="outline" onClick={() => save({ analytics: true, advertising: true })}>
            {t.consent.acceptAll}
          </Button>
        </div>
      </div>
    </section>
  );
}

function CookiePreferences({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { t } = useI18n();
  const { choice, gpc, save } = useConsent();
  const [draft, setDraft] = useState<ConsentChoice>(choice ?? NONE);

  useEffect(() => {
    if (open) setDraft(choice ?? NONE);
  }, [open, choice]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92vh] max-w-lg overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="text-lg font-semibold">{t.consent.prefsTitle}</DialogTitle>
          <DialogDescription className="text-sm text-muted-foreground">{t.consent.prefsDesc}</DialogDescription>
        </DialogHeader>
        <div className="flex flex-col divide-y divide-border rounded-lg border border-border">
          <PreferenceRow title={t.consent.necessary} description={t.consent.necessaryDesc} checked disabled alwaysOnLabel={t.consent.alwaysOn} />
          <PreferenceRow
            title={t.consent.analytics}
            description={t.consent.analyticsDesc}
            checked={draft.analytics}
            onChange={(analytics) => setDraft((d) => ({ ...d, analytics }))}
          />
          <PreferenceRow
            title={t.consent.advertising}
            description={gpc ? `${t.consent.advertisingDesc} ${t.consent.gpcOn}` : t.consent.advertisingDesc}
            checked={draft.advertising && !gpc}
            disabled={gpc}
            onChange={(advertising) => setDraft((d) => ({ ...d, advertising }))}
          />
        </div>
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="outline" onClick={() => save(NONE)}>
            {t.consent.rejectAll}
          </Button>
          <Button variant="outline" onClick={() => save({ analytics: true, advertising: !gpc })}>
            {t.consent.acceptAll}
          </Button>
          <Button onClick={() => save({ analytics: draft.analytics, advertising: draft.advertising && !gpc })}>{t.consent.save}</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function PreferenceRow({
  title,
  description,
  checked,
  disabled,
  onChange,
  alwaysOnLabel,
}: {
  title: string;
  description: string;
  checked: boolean;
  disabled?: boolean;
  onChange?: (checked: boolean) => void;
  alwaysOnLabel?: string;
}) {
  const id = `consent-${title.toLowerCase().replace(/\W+/g, "-")}`;
  return (
    <div className="flex items-start justify-between gap-4 p-4">
      <div>
        <p id={id} className="text-sm font-medium">
          {title}
        </p>
        <p className="mt-1 text-xs leading-5 text-muted-foreground">{description}</p>
      </div>
      {alwaysOnLabel ? (
        <span className="shrink-0 text-xs font-medium text-muted-foreground">{alwaysOnLabel}</span>
      ) : (
        <button
          type="button"
          role="switch"
          aria-checked={checked}
          aria-labelledby={id}
          disabled={disabled}
          onClick={() => onChange?.(!checked)}
          className={cn(
            "relative mt-0.5 inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50",
            checked ? "bg-primary" : "bg-input",
          )}
        >
          <span className={cn("inline-block h-5 w-5 rounded-full bg-white shadow transition-transform", checked ? "translate-x-5 rtl:-translate-x-5" : "translate-x-0.5 rtl:-translate-x-0.5")} />
        </button>
      )}
    </div>
  );
}

export function CookieSettingsButton({ className, children }: { className?: string; children?: ReactNode }) {
  const { t } = useI18n();
  const { openPreferences } = useConsent();
  return (
    <button type="button" onClick={openPreferences} className={className}>
      {children ?? t.consent.cookieSettings}
    </button>
  );
}

/** "Do Not Sell or Share My Personal Information": turns advertising off on this browser. */
export function DoNotSellButton({ className, children }: { className?: string; children?: ReactNode }) {
  const { t } = useI18n();
  const { optOutOfSale } = useConsent();
  return (
    <button type="button" onClick={optOutOfSale} className={className}>
      {children ?? t.consent.doNotSell}
    </button>
  );
}

/** "Cookie settings" and "Do Not Sell or Share" links for every footer. */
export function PrivacyChoicesLinks({ className }: { className?: string }) {
  return (
    <>
      <CookieSettingsButton className={className} />
      <DoNotSellButton className={className} />
    </>
  );
}

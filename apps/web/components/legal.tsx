"use client";

import Link from "next/link";
import { Sparkles } from "lucide-react";
import { cn } from "@/lib/utils";
import { useI18n } from "@/lib/i18n/provider";
import { LanguageSwitcher } from "@/components/language-switcher";
import { LEGAL_CONTACT_EMAIL } from "@/lib/legal";
import { PrivacyChoicesLinks } from "@/components/consent";

const linkClass = "font-medium text-primary hover:underline";

/** Consent line shown at the bottom of the login and register forms. */
export function LegalNotice({ className }: { className?: string }) {
  const { t, rich } = useI18n();
  return (
    <p className={cn("text-center text-xs leading-5 text-muted-foreground", className)}>
      {rich(t.legal.notice, {
        terms: (
          <Link href="/terms" className={linkClass}>
            {t.legal.termsOfService}
          </Link>
        ),
        privacy: (
          <Link href="/privacy" className={linkClass}>
            {t.legal.privacyPolicy}
          </Link>
        ),
      })}
    </p>
  );
}

export interface LegalSection {
  heading: string;
  body: React.ReactNode;
}

/** The legal texts themselves are English only; everything around them follows the visitor's language. */
export function LegalPage({ title, updated, intro, sections }: { title: string; updated: string; intro: React.ReactNode; sections: LegalSection[] }) {
  const { t, f, locale } = useI18n();
  return (
    <div className="min-h-screen bg-gradient-hero px-4 py-12">
      <div className="mx-auto mb-10 flex max-w-3xl items-center justify-between gap-4">
        <Link href="/" className="inline-flex items-center gap-2 text-sm font-semibold">
          <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary text-primary-foreground">
            <Sparkles className="h-4 w-4" />
          </span>
          ChannelBase
        </Link>
        <LanguageSwitcher />
      </div>
      {locale !== "en" && <p className="mx-auto mb-6 max-w-3xl rounded-lg border border-border bg-secondary/50 px-4 py-2 text-sm text-muted-foreground">{t.legal.englishOnly}</p>}
      <article lang="en" dir="ltr" className="mx-auto max-w-3xl animate-fade-in text-left">
        <h1 className="text-3xl font-bold tracking-tight">{title}</h1>
        <p className="mt-2 text-sm text-muted-foreground">{f(t.legal.lastUpdated, { date: updated })}</p>
        <div className="mt-6 space-y-3 text-[15px] leading-7">{intro}</div>
        {sections.map((section, i) => (
          <section key={section.heading} className="mt-10">
            <h2 className="text-lg font-semibold">
              {i + 1}. {section.heading}
            </h2>
            <div className="mt-3 space-y-3 text-[15px] leading-7 [&_a]:font-medium [&_a]:text-primary hover:[&_a]:underline [&_ul]:list-disc [&_ul]:space-y-1.5 [&_ul]:pl-5">
              {section.body}
            </div>
          </section>
        ))}
      </article>
      <footer className="mx-auto mt-16 flex max-w-3xl flex-wrap gap-x-6 gap-y-2 border-t pt-6 text-sm text-muted-foreground">
          <Link href="/terms" className="hover:text-foreground">
            {t.footer.terms}
          </Link>
          <Link href="/privacy" className="hover:text-foreground">
            {t.footer.privacy}
          </Link>
          <PrivacyChoicesLinks className="text-start hover:text-foreground" />
          <Link href="/login" className="hover:text-foreground">
            {t.common.signIn}
          </Link>
          <a href={`mailto:${LEGAL_CONTACT_EMAIL}`} className="hover:text-foreground">
            {LEGAL_CONTACT_EMAIL}
          </a>
      </footer>
    </div>
  );
}

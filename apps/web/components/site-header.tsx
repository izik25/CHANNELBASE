"use client";

import Link from "next/link";
import { Sparkles } from "lucide-react";
import { useI18n } from "@/lib/i18n/provider";
import { LanguageSwitcher } from "@/components/language-switcher";

export function Logo() {
  return (
    <Link href="/" className="flex items-center gap-2 font-semibold">
      <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary text-primary-foreground">
        <Sparkles className="h-4 w-4" aria-hidden />
      </span>
      ChannelBase
    </Link>
  );
}

/**
 * Sticky header for the public pages. The landing page passes its own interactive buttons;
 * other pages get plain links that work without JavaScript.
 */
export function SiteHeader({ actions }: { actions?: React.ReactNode }) {
  const { t } = useI18n();
  return (
    <header className="sticky top-0 z-40 border-b border-border bg-background/80 backdrop-blur">
      <div className="container flex h-16 items-center justify-between gap-3">
        <Logo />
        <nav className="flex items-center gap-1 sm:gap-2">
          <a href="/#how-it-works" className="hidden px-3 text-sm text-muted-foreground hover:text-foreground md:inline">
            {t.landing.howItWorks}
          </a>
          <a href="/#pricing" className="hidden px-3 text-sm text-muted-foreground hover:text-foreground md:inline">
            {t.landing.pricing}
          </a>
          <a href="/#faq" className="hidden px-3 text-sm text-muted-foreground hover:text-foreground md:inline">
            {t.landing.faq}
          </a>
          <LanguageSwitcher />
          {actions ?? (
            <>
              <Link href="/login" className="inline-flex h-8 items-center rounded-md px-3 text-xs font-medium hover:bg-secondary">
                {t.common.signIn}
              </Link>
              <Link href="/#start" className="inline-flex h-8 items-center rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground shadow-sm hover:bg-primary/90">
                {t.landing.getStarted}
              </Link>
            </>
          )}
        </nav>
      </div>
    </header>
  );
}

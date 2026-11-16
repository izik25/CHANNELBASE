"use client";

import Link from "next/link";
import { useI18n } from "@/lib/i18n/provider";
import { PrivacyChoicesLinks } from "@/components/consent";
import { LEGAL_CONTACT_EMAIL } from "@/lib/legal";
import { cn } from "@/lib/utils";

const linkClass = "hover:text-foreground";

/** Footer for the public pages: legal links, privacy choices and the support address. */
export function SiteFooter({ className }: { className?: string }) {
  const { t } = useI18n();
  return (
    <footer className={cn("border-t border-border", className)}>
      <div className="container flex flex-col gap-4 py-8 text-sm text-muted-foreground">
        <nav aria-label="Legal" className="flex flex-wrap gap-x-5 gap-y-2">
          <Link href="/terms" className={linkClass}>
            {t.footer.terms}
          </Link>
          <Link href="/privacy" className={linkClass}>
            {t.footer.privacy}
          </Link>
          <Link href="/faq" className={linkClass}>
            {t.landing.faq}
          </Link>
          <PrivacyChoicesLinks className={cn(linkClass, "text-start")} />
          <a href={`mailto:${LEGAL_CONTACT_EMAIL}`} className={linkClass} dir="ltr">
            {LEGAL_CONTACT_EMAIL}
          </a>
        </nav>
        <div className="flex flex-col gap-1 text-xs sm:flex-row sm:justify-between">
          <span>© {new Date().getFullYear()} ChannelBase</span>
          <span>{t.footer.operatedBy}</span>
        </div>
      </div>
    </footer>
  );
}

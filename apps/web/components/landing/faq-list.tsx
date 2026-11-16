"use client";

import { ChevronDown } from "lucide-react";
import { useI18n } from "@/lib/i18n/provider";
import { LEGAL_CONTACT_EMAIL } from "@/lib/legal";

/** The FAQ as native <details> elements: readable and usable without JavaScript, and in the first HTML. */
export function FaqList() {
  const { t, rich } = useI18n();
  const email = (
    <a href={`mailto:${LEGAL_CONTACT_EMAIL}`} className="font-medium text-primary hover:underline" dir="ltr">
      {LEGAL_CONTACT_EMAIL}
    </a>
  );
  return (
    <div className="mx-auto flex max-w-3xl flex-col divide-y divide-border rounded-xl border border-border bg-card">
      {t.landing.faqItems.map((item) => (
        <details key={item.q} className="group px-5 py-4 [&_summary::-webkit-details-marker]:hidden">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-4 font-medium">
            <h3 className="text-base">{item.q}</h3>
            <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180" aria-hidden />
          </summary>
          <p className="mt-3 text-sm leading-6 text-muted-foreground">{rich(item.a, { email })}</p>
        </details>
      ))}
    </div>
  );
}

"use client";

import Link from "next/link";
import { useI18n } from "@/lib/i18n/provider";
import { SiteHeader } from "@/components/site-header";
import { SiteFooter } from "@/components/site-footer";
import { buttonVariants } from "@/components/ui/button";
import { FaqList } from "./faq-list";

export function FaqPageContent() {
  const { t } = useI18n();
  return (
    <div className="min-h-screen bg-background">
      <SiteHeader />
      <main className="container py-12 sm:py-16">
        <h1 className="mb-8 text-center text-3xl font-bold tracking-tight sm:text-4xl">{t.landing.faqTitle}</h1>
        <FaqList />
        <div className="mt-10 flex justify-center">
          <Link href="/#start" className={buttonVariants({ size: "lg" })}>
            {t.landing.heroCta}
          </Link>
        </div>
      </main>
      <SiteFooter />
    </div>
  );
}

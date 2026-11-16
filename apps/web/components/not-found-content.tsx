"use client";

import Link from "next/link";
import { useI18n } from "@/lib/i18n/provider";
import { SiteHeader } from "@/components/site-header";
import { SiteFooter } from "@/components/site-footer";
import { buttonVariants } from "@/components/ui/button";

export function NotFoundContent() {
  const { t } = useI18n();
  return (
    <div className="flex min-h-screen flex-col bg-background">
      <SiteHeader />
      <main className="container flex flex-1 flex-col items-center justify-center gap-4 py-24 text-center">
        <p className="text-sm font-semibold text-primary">404</p>
        <h1 className="text-3xl font-bold tracking-tight">{t.notFound.title}</h1>
        <p className="max-w-md text-muted-foreground">{t.notFound.text}</p>
        <Link href="/" className={buttonVariants()}>
          {t.notFound.home}
        </Link>
      </main>
      <SiteFooter />
    </div>
  );
}

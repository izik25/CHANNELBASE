"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { BarChart3, CalendarDays, Check, Clapperboard, Palette, ShieldCheck, Sparkles, Tag, Users, Youtube } from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import { clearPendingIntent, savePendingIntent, type PendingIntent } from "@/lib/pending-intent";
import { useI18n } from "@/lib/i18n/provider";
import { LEGAL_CONTACT_EMAIL } from "@/lib/legal";
import { ChannelWizard } from "@/components/channel-wizard";
import { AuthDialog, type AuthMode } from "@/components/auth-dialog";
import { planFeatures, type Plan } from "@/components/plans-dialog";
import { SiteHeader } from "@/components/site-header";
import { SiteFooter } from "@/components/site-footer";
import { Button, buttonVariants } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { promotionLastDay, type PublicPromotion } from "@/lib/promotion";
import { PlanPrice } from "@/components/plan-price";
import { DemoSection, type DemoConfig, type SampleChannelConfig } from "./demo";
import { FaqList } from "./faq-list";

const FEATURE_ICONS = [Palette, Users, CalendarDays, Clapperboard, Youtube, BarChart3];
const POPULAR_PLAN_NAME = "Growth";
const PROMPT_FIELD_ID = "channel-idea";
/** Mirrors the wizard's own minimum before it moves past the idea step. */
const MIN_PROMPT_LENGTH = 10;

function focusPrompt() {
  document.getElementById("start")?.scrollIntoView({ behavior: "smooth", block: "start" });
  window.setTimeout(() => document.getElementById(PROMPT_FIELD_ID)?.focus({ preventScroll: true }), 400);
}

/**
 * The public homepage. Server-rendered with the plans already in it (app/page.tsx), so crawlers,
 * link previews and visitors without JavaScript get the full page; the idea prompt, the sign-up
 * dialog and the waitlist form come alive after hydration.
 */
export function Landing({
  plans,
  promotion,
  demo,
  sample,
}: {
  plans: Plan[];
  /** The running sale (shared/promotions.ts), or null. Checkout applies it on the server. */
  promotion: PublicPromotion | null;
  demo: DemoConfig;
  sample: SampleChannelConfig;
}) {
  const { user } = useAuth();
  const router = useRouter();
  const i18n = useI18n();
  const { t, f, rich, locale } = i18n;
  const l = t.landing;
  const [auth, setAuth] = useState<AuthMode | null>(null);
  const prompt = useRef("");
  const promoVars = promotion ? { percent: promotion.percentOff, date: promotionLastDay(promotion, locale) } : null;

  // Signed-in visitors belong in the app.
  useEffect(() => {
    if (user) router.replace("/dashboard");
  }, [user, router]);

  /** Any action on the page: remember what they were doing, then ask them to sign up. */
  function requireSignUp(intent: PendingIntent) {
    savePendingIntent(intent);
    setAuth("register");
  }

  function signIn(e: React.MouseEvent) {
    e.preventDefault();
    clearPendingIntent();
    setAuth("login");
  }

  /** Header "Get started": straight to sign-up if they already typed an idea, else to the prompt. */
  function getStarted(e: React.MouseEvent) {
    e.preventDefault();
    const idea = prompt.current.trim();
    if (idea.length >= MIN_PROMPT_LENGTH) requireSignUp({ prompt: idea });
    else focusPrompt();
  }

  const toPrompt = (e: React.MouseEvent) => {
    e.preventDefault();
    focusPrompt();
  };

  const email = (
    <a href={`mailto:${LEGAL_CONTACT_EMAIL}`} className="font-medium text-primary hover:underline" dir="ltr">
      {LEGAL_CONTACT_EMAIL}
    </a>
  );

  return (
    <div className="min-h-screen bg-background">
      {promoVars && (
        <div className="bg-primary px-4 py-2 text-center text-sm font-medium text-primary-foreground">
          <Tag className="me-1.5 inline h-4 w-4 align-[-3px]" aria-hidden />
          {f(t.promo.bar, promoVars)}{" "}
          <a href="#pricing" className="whitespace-nowrap underline underline-offset-2">
            {t.promo.cta}
          </a>
        </div>
      )}
      <SiteHeader
        actions={
          <>
            <a href="/login" onClick={signIn} className={buttonVariants({ variant: "ghost", size: "sm" })}>
              {t.common.signIn}
            </a>
            <a href="#start" onClick={getStarted} className={buttonVariants({ size: "sm" })}>
              {l.getStarted}
            </a>
          </>
        }
      />

      <main>
        {/* 2. Hero */}
        <section id="start" className="scroll-mt-16 bg-gradient-hero">
          <div className="container py-12 sm:py-16">
            <div className="mx-auto mb-10 max-w-3xl text-center">
              <Badge variant="secondary" className="mb-5 gap-1.5 px-3 py-1">
                <Sparkles className="h-3.5 w-3.5 text-primary" aria-hidden />
                {l.heroBadge}
              </Badge>
              <h1 className="text-4xl font-bold tracking-tight sm:text-5xl">{l.heroTitle}</h1>
              <p className="mx-auto mt-4 max-w-2xl text-lg text-muted-foreground">{l.heroSubtitle}</p>
            </div>
            <ChannelWizard
              onGuestContinue={(idea) => requireSignUp({ prompt: idea })}
              onPromptChange={(value) => (prompt.current = value)}
              promptFieldId={PROMPT_FIELD_ID}
            />
            <div className="mx-auto mt-6 flex max-w-3xl flex-col items-center gap-2 text-center text-sm text-muted-foreground">
              <p>{l.heroMicrocopy}</p>
              <p className="flex items-center gap-1.5">
                <ShieldCheck className="h-4 w-4 shrink-0 text-primary" aria-hidden />
                {l.heroTrust}
              </p>
              <a href="#how-it-works" className="mt-1 font-medium text-primary hover:underline">
                {l.heroSecondary}
              </a>
            </div>
          </div>
        </section>

        {/* 3. Demo + sample channel */}
        <DemoSection demo={demo} sample={sample} />

        {/* 4. How it works */}
        <section id="how-it-works" className="scroll-mt-16 border-y border-border bg-secondary/40">
          <div className="container py-16 sm:py-20">
            <div className="mx-auto mb-10 max-w-2xl text-center">
              <h2 className="text-2xl font-bold tracking-tight sm:text-3xl">{l.howItWorks}</h2>
              <p className="mt-2 text-muted-foreground">{l.howItWorksIntro}</p>
            </div>
            <ol className="mx-auto grid max-w-5xl grid-cols-1 gap-6 md:grid-cols-3">
              {l.steps.map((step, i) => (
                <li key={step.title} className="flex flex-col gap-2 rounded-xl border border-border bg-card p-5">
                  <span className="flex h-9 w-9 items-center justify-center rounded-full bg-primary text-sm font-semibold text-primary-foreground">{i + 1}</span>
                  <h3 className="font-semibold">{step.title}</h3>
                  <p className="text-sm text-muted-foreground">{step.text}</p>
                </li>
              ))}
            </ol>
          </div>
        </section>

        {/* 5. What you get */}
        <section className="container py-16 sm:py-20">
          <div className="mx-auto mb-10 max-w-2xl text-center">
            <h2 className="text-2xl font-bold tracking-tight sm:text-3xl">{l.featuresTitle}</h2>
            <p className="mt-2 text-muted-foreground">{l.featuresSubtitle}</p>
          </div>
          <div className="mx-auto grid max-w-5xl grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {l.features.map(({ title, text }, i) => {
              const Icon = FEATURE_ICONS[i] ?? Sparkles;
              return (
                <div key={title} className="rounded-xl border border-border bg-card p-5">
                  <span className="mb-3 flex h-10 w-10 items-center justify-center rounded-lg bg-primary/10 text-primary">
                    <Icon className="h-5 w-5" aria-hidden />
                  </span>
                  <h3 className="font-semibold">{title}</h3>
                  <p className="mt-1 text-sm text-muted-foreground">{text}</p>
                </div>
              );
            })}
          </div>
        </section>

        {/* 6. What counts as a video. Matches the API: claimVideoForEpisode (apps/api/src/services/
            subscription-service.ts) counts every episode once when production starts, whatever its
            format (Short or episode); channel setup never touches the quota. */}
        <section id="what-counts" className="scroll-mt-16 border-y border-border bg-secondary/40">
          <div className="container py-16 sm:py-20">
            <div className="mx-auto max-w-3xl">
              <h2 className="text-2xl font-bold tracking-tight sm:text-3xl">{l.videoTitle}</h2>
              <div className="mt-4 flex flex-col gap-3 text-muted-foreground">
                {l.videoBody.map((paragraph) => (
                  <p key={paragraph}>{paragraph}</p>
                ))}
              </div>
            </div>
          </div>
        </section>

        {/* 7. Pricing */}
        <section id="pricing" className="container scroll-mt-16 py-16 sm:py-20">
          <div className="mx-auto mb-10 max-w-2xl text-center">
            <h2 className="text-2xl font-bold tracking-tight sm:text-3xl">{l.pricingTitle}</h2>
            <p className="mt-2 text-muted-foreground">{l.pricingSubtitle}</p>
            {promoVars && (
              <p className="mt-4 inline-flex items-center gap-2 rounded-full bg-primary/10 px-4 py-1.5 text-sm font-medium text-primary">
                <Tag className="h-4 w-4 shrink-0" aria-hidden />
                {f(t.promo.note, promoVars)}
              </p>
            )}
          </div>
          <div className="mx-auto grid max-w-4xl grid-cols-1 gap-4 sm:grid-cols-3">
            {plans.map((plan) => {
              const popular = plan.name === POPULAR_PLAN_NAME;
              return (
                <div key={plan.id} className={cn("flex flex-col gap-4 rounded-xl border border-border bg-card p-6", popular && "border-primary ring-1 ring-primary")}>
                  <div className="flex items-center justify-between">
                    <h3 className="font-semibold">{plan.name}</h3>
                    {popular && <Badge>{t.plans.mostPopular}</Badge>}
                  </div>
                  {promoVars && <p className="-mb-2 text-xs font-semibold text-primary">{f(t.promo.badge, promoVars)}</p>}
                  <PlanPrice priceUsd={plan.priceUsd} promotion={promotion} className="text-4xl" />
                  <ul className="flex flex-1 flex-col gap-2 text-sm">
                    {planFeatures(plan, i18n).map((feature) => (
                      <li key={feature} className="flex gap-2">
                        <Check className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden />
                        {feature}
                      </li>
                    ))}
                  </ul>
                  <Button variant={popular ? "default" : "outline"} onClick={() => requireSignUp({ planId: plan.id })}>
                    {f(t.plans.choose, { plan: plan.name })}
                  </Button>
                </div>
              );
            })}
          </div>
          <ul className="mx-auto mt-6 flex max-w-4xl flex-col gap-1.5 text-sm text-muted-foreground">
            {l.pricingNotes.map((note) => (
              <li key={note} className="flex gap-2">
                <span aria-hidden>·</span>
                <span>
                  {rich(note, {
                    link: (
                      <a href="#what-counts" className="font-medium text-primary hover:underline">
                        {l.videoTitle}
                      </a>
                    ),
                  })}
                </span>
              </li>
            ))}
          </ul>

        </section>

        {/* 8. FAQ */}
        <section id="faq" className="scroll-mt-16 border-y border-border bg-secondary/40">
          <div className="container py-16 sm:py-20">
            <h2 className="mb-8 text-center text-2xl font-bold tracking-tight sm:text-3xl">{l.faqTitle}</h2>
            <FaqList />
          </div>
        </section>

        {/* 9. Trust (no testimonials, ratings or numbers) */}
        <section className="container py-16 sm:py-20">
          <h2 className="mb-8 text-center text-2xl font-bold tracking-tight sm:text-3xl">{l.trustTitle}</h2>
          <ul className="mx-auto grid max-w-4xl grid-cols-1 gap-3 sm:grid-cols-2">
            {l.trustItems.map((item) => (
              <li key={item} className="flex gap-2 rounded-lg border border-border bg-card p-4 text-sm">
                <Check className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden />
                <span>{rich(item, { email })}</span>
              </li>
            ))}
          </ul>
        </section>

        {/* 10. Final CTA */}
        <section className="container pb-20">
          <div className="mx-auto flex max-w-4xl flex-col items-center gap-4 rounded-2xl bg-primary px-6 py-12 text-center text-primary-foreground">
            <h2 className="text-2xl font-bold tracking-tight sm:text-3xl">{l.ctaTitle}</h2>
            <p className="max-w-xl text-primary-foreground/80">{l.ctaText}</p>
            <a href="#start" onClick={toPrompt} className={buttonVariants({ size: "lg", variant: "secondary" })}>
              {l.ctaButton}
            </a>
          </div>
        </section>
      </main>

      <SiteFooter />

      <AuthDialog
        open={auth !== null}
        initialMode={auth ?? "register"}
        onOpenChange={(open) => {
          if (open) return;
          setAuth(null);
          clearPendingIntent();
        }}
        onAuthenticated={() => router.replace("/dashboard")}
      />
    </div>
  );
}

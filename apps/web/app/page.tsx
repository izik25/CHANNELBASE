"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { BarChart3, CalendarDays, Check, Clapperboard, Palette, Sparkles, Users, Youtube } from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import { api } from "@/lib/api-client";
import { clearPendingIntent, savePendingIntent, type PendingIntent } from "@/lib/pending-intent";
import { ChannelWizard } from "@/components/channel-wizard";
import { AuthDialog, type AuthMode } from "@/components/auth-dialog";
import type { Plan } from "@/components/plans-dialog";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

const FEATURES = [
  { icon: Palette, title: "Name, logo and brand", text: "Name ideas, a logo designed for you and a full brand kit: colors, tone and style." },
  { icon: Users, title: "Recurring characters", text: "Hosts and characters with a consistent look and voice across every episode." },
  { icon: CalendarDays, title: "Content plan", text: "A weekly calendar of episodes and Shorts built around your audience." },
  { icon: Clapperboard, title: "Videos produced for you", text: "Script, voice-over, visuals, music and editing. Every episode, start to finish." },
  { icon: Youtube, title: "Published to YouTube", text: "Connect your channel once and episodes go out on schedule with titles and thumbnails." },
  { icon: BarChart3, title: "Analytics", text: "See what's working and let the plan adapt to your audience." },
];

const HOW_IT_WORKS = [
  { title: "Describe your idea", text: "A sentence or two about the niche and who it's for." },
  { title: "Pick a name and logo", text: "Choose from our ideas or bring your own." },
  { title: "We build the channel", text: "Brand, characters and a content plan in minutes." },
  { title: "Videos every week", text: "Produced and published on your plan's schedule." },
];

const POPULAR_PLAN_NAME = "Growth";

export default function RootPage() {
  const { user, loading } = useAuth();
  const router = useRouter();

  useEffect(() => {
    if (!loading && user) router.replace("/dashboard");
  }, [loading, user, router]);

  if (loading || user) {
    return (
      <div className="flex h-screen items-center justify-center bg-gradient-hero">
        <div className="flex flex-col items-center gap-3 text-muted-foreground">
          <Sparkles className="h-6 w-6 animate-pulse-soft text-primary" />
          <p className="text-sm">Loading ChannelBase...</p>
        </div>
      </div>
    );
  }

  return <Landing onAuthenticated={() => router.replace("/dashboard")} />;
}

function Landing({ onAuthenticated }: { onAuthenticated: () => void }) {
  const [auth, setAuth] = useState<AuthMode | null>(null);
  const [plans, setPlans] = useState<Plan[] | null>(null);

  useEffect(() => {
    api
      .get<{ plans: Plan[] }>("/billing/plans")
      .then((r) => setPlans(r.plans))
      .catch(() => setPlans([]));
  }, []);

  /** Any action on the page: remember what they were doing, then ask them to sign up. */
  function requireSignUp(intent: PendingIntent) {
    savePendingIntent(intent);
    setAuth("register");
  }

  function signIn() {
    clearPendingIntent();
    setAuth("login");
  }

  return (
    <div className="min-h-screen bg-background">
      <header className="sticky top-0 z-40 border-b border-border bg-background/80 backdrop-blur">
        <div className="container flex h-16 items-center justify-between gap-3">
          <Link href="/" className="flex items-center gap-2 font-semibold">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary text-primary-foreground">
              <Sparkles className="h-4 w-4" />
            </span>
            ChannelBase
          </Link>
          <nav className="flex items-center gap-1 sm:gap-2">
            <a href="#how-it-works" className="hidden px-3 text-sm text-muted-foreground hover:text-foreground md:inline">
              How it works
            </a>
            <a href="#pricing" className="hidden px-3 text-sm text-muted-foreground hover:text-foreground md:inline">
              Pricing
            </a>
            <Button variant="ghost" size="sm" onClick={signIn}>
              Sign in
            </Button>
            <Button size="sm" onClick={() => requireSignUp({})}>
              Get started
            </Button>
          </nav>
        </div>
      </header>

      <main>
        <section className="bg-gradient-hero">
          <div className="container py-12 sm:py-16">
            <div className="mb-8 flex justify-center">
              <Badge variant="secondary" className="gap-1.5 px-3 py-1">
                <Sparkles className="h-3.5 w-3.5 text-primary" />
                Your YouTube channel, built and run by AI
              </Badge>
            </div>
            <ChannelWizard onGuestContinue={(prompt) => requireSignUp({ prompt })} />
          </div>
        </section>

        <section className="container py-16 sm:py-20">
          <div className="mx-auto mb-10 max-w-2xl text-center">
            <h2 className="text-2xl font-bold tracking-tight sm:text-3xl">Everything a channel needs</h2>
            <p className="mt-2 text-muted-foreground">From the first idea to a video on YouTube every week, without filming or editing anything yourself.</p>
          </div>
          <div className="mx-auto grid max-w-5xl grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {FEATURES.map(({ icon: Icon, title, text }) => (
              <div key={title} className="rounded-xl border border-border bg-card p-5">
                <span className="mb-3 flex h-10 w-10 items-center justify-center rounded-lg bg-primary/10 text-primary">
                  <Icon className="h-5 w-5" />
                </span>
                <p className="font-semibold">{title}</p>
                <p className="mt-1 text-sm text-muted-foreground">{text}</p>
              </div>
            ))}
          </div>
        </section>

        <section id="how-it-works" className="scroll-mt-16 border-y border-border bg-secondary/40">
          <div className="container py-16 sm:py-20">
            <h2 className="mb-10 text-center text-2xl font-bold tracking-tight sm:text-3xl">How it works</h2>
            <ol className="mx-auto grid max-w-5xl grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-4">
              {HOW_IT_WORKS.map((step, i) => (
                <li key={step.title} className="flex flex-col gap-2">
                  <span className="flex h-9 w-9 items-center justify-center rounded-full bg-primary text-sm font-semibold text-primary-foreground">{i + 1}</span>
                  <p className="font-semibold">{step.title}</p>
                  <p className="text-sm text-muted-foreground">{step.text}</p>
                </li>
              ))}
            </ol>
          </div>
        </section>

        <section id="pricing" className="container scroll-mt-16 py-16 sm:py-20">
          <div className="mx-auto mb-10 max-w-2xl text-center">
            <h2 className="text-2xl font-bold tracking-tight sm:text-3xl">Simple monthly plans</h2>
            <p className="mt-2 text-muted-foreground">Channel setup, branding and planning are free. A plan covers the videos produced each month.</p>
          </div>
          <div className="mx-auto grid max-w-4xl grid-cols-1 gap-4 sm:grid-cols-3">
            {plans === null
              ? Array.from({ length: 3 }).map((_, i) => <Skeleton key={i} className="h-72" />)
              : plans.map((plan) => {
                  const popular = plan.name === POPULAR_PLAN_NAME;
                  return (
                    <div key={plan.id} className={cn("flex flex-col gap-4 rounded-xl border border-border bg-card p-6", popular && "border-primary ring-1 ring-primary")}>
                      <div className="flex items-center justify-between">
                        <p className="font-semibold">{plan.name}</p>
                        {popular && <Badge>Most popular</Badge>}
                      </div>
                      <p className="text-4xl font-bold">
                        ${Number(plan.priceUsd).toFixed(0)}
                        <span className="text-sm font-normal text-muted-foreground">/mo</span>
                      </p>
                      <ul className="flex flex-1 flex-col gap-2 text-sm">
                        {plan.features.map((feature) => (
                          <li key={feature} className="flex gap-2">
                            <Check className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
                            {feature}
                          </li>
                        ))}
                      </ul>
                      <Button variant={popular ? "default" : "outline"} onClick={() => requireSignUp({ planId: plan.id })}>
                        Choose {plan.name}
                      </Button>
                    </div>
                  );
                })}
          </div>
        </section>

        <section className="container pb-20">
          <div className="mx-auto flex max-w-4xl flex-col items-center gap-4 rounded-2xl bg-primary px-6 py-12 text-center text-primary-foreground">
            <h2 className="text-2xl font-bold tracking-tight sm:text-3xl">Ready to launch your channel?</h2>
            <p className="max-w-xl text-primary-foreground/80">Describe it in a sentence. We'll handle the name, the brand, the plan and the videos.</p>
            <Button size="lg" variant="secondary" onClick={() => window.scrollTo({ top: 0, behavior: "smooth" })}>
              Start with your idea
            </Button>
          </div>
        </section>
      </main>

      <footer className="border-t border-border">
        <div className="container flex flex-col items-center justify-between gap-3 py-6 text-sm text-muted-foreground sm:flex-row">
          <span>© {new Date().getFullYear()} ChannelBase</span>
          <div className="flex gap-4">
            <Link href="/terms" className="hover:text-foreground">
              Terms
            </Link>
            <Link href="/privacy" className="hover:text-foreground">
              Privacy
            </Link>
          </div>
        </div>
      </footer>

      <AuthDialog
        open={auth !== null}
        initialMode={auth ?? "register"}
        onOpenChange={(open) => {
          if (open) return;
          setAuth(null);
          clearPendingIntent();
        }}
        onAuthenticated={onAuthenticated}
      />
    </div>
  );
}

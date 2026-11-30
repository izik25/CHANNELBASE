"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowRight } from "lucide-react";
import { useRequireAuth } from "@/lib/auth-context";
import { api } from "@/lib/api-client";
import { AppShell } from "@/components/app-shell";
import { parseChannelBrief } from "@channelbase/shared";
import { ChannelWizard, type WizardResume } from "@/components/channel-wizard";
import { PlansDialog, type BillingResponse } from "@/components/plans-dialog";
import { takePendingIntent, type PendingIntent } from "@/lib/pending-intent";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { useI18n } from "@/lib/i18n/provider";

interface ChannelSummary {
  id: string;
  name: string;
  tagline: string | null;
  status: string;
  draftPrompt: string | null;
  avatarUrl: string | null;
  createdAt: string;
  /** The interview answers, stored raw; read with parseChannelBrief. */
  brief: unknown;
}

export default function DashboardPage() {
  const { user, loading } = useRequireAuth();
  const { t } = useI18n();
  const router = useRouter();
  const [channels, setChannels] = useState<ChannelSummary[] | null>(null);
  const [resume, setResume] = useState<WizardResume | null>(null);
  // Set when the visitor just signed up from the landing page: plans first, then their idea.
  const [intent, setIntent] = useState<PendingIntent | null>(null);
  const [plansOpen, setPlansOpen] = useState(false);
  const [resumeIdea, setResumeIdea] = useState(false);
  const intentTaken = useRef(false);

  useEffect(() => {
    if (!user) return;
    api.get<{ channels: ChannelSummary[] }>("/channels").then((r) => setChannels(r.channels));
  }, [user]);

  useEffect(() => {
    if (!user || intentTaken.current) return;
    intentTaken.current = true;
    const pending = takePendingIntent();
    if (!pending) return;
    setIntent(pending);
    api
      .get<BillingResponse>("/billing")
      .then((billing) => {
        if (billing.subscription?.status === "ACTIVE") setResumeIdea(true);
        else setPlansOpen(true);
      })
      .catch(() => setResumeIdea(true));
  }, [user]);

  function openChannel(c: ChannelSummary) {
    // Drafts and in-flight builds go back into the wizard instead of an empty workspace.
    if ((c.status === "DRAFT" || c.status === "BUILDING") && c.draftPrompt) {
      setIntent(null);
      setResume({ channelId: c.id, prompt: c.draftPrompt, name: c.name, tagline: c.tagline, logoUrl: c.avatarUrl, building: c.status === "BUILDING", brief: parseChannelBrief(c.brief) });
      window.scrollTo({ top: 0, behavior: "smooth" });
      return;
    }
    router.push(`/channels/${c.id}`);
  }

  if (loading || !user) {
    return (
      <div className="flex h-screen items-center justify-center">
        <Skeleton className="h-8 w-32" />
      </div>
    );
  }

  return (
    <AppShell>
      <PlansDialog
        open={plansOpen}
        onOpenChange={(open) => {
          setPlansOpen(open);
          if (!open) setResumeIdea(true);
        }}
        initialPlanId={intent?.planId}
        reason={t.dashboard.welcomeReason}
      />

      {/* Remounting on resume resets the wizard to that draft's state. */}
      <ChannelWizard
        key={resume?.channelId ?? (resumeIdea && intent?.prompt ? "landing-idea" : "new")}
        resume={resume}
        onExit={resume ? () => setResume(null) : undefined}
        initialPrompt={intent?.prompt}
        autoStart={resumeIdea && !!intent?.prompt}
      />

      <div className="mx-auto mt-12 max-w-5xl">
        <h2 className="mb-4 text-lg font-semibold">{t.dashboard.yourChannels}</h2>
        {channels === null ? (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {Array.from({ length: 3 }).map((_, i) => (
              <Skeleton key={i} className="h-32" />
            ))}
          </div>
        ) : channels.length === 0 ? (
          <p className="rounded-lg border border-dashed border-border p-8 text-center text-sm text-muted-foreground">
            {t.dashboard.noChannels}
          </p>
        ) : (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {channels.map((c) => (
              <Card key={c.id} className="group cursor-pointer transition-shadow hover:shadow-md" onClick={() => openChannel(c)}>
                <CardContent className="flex gap-3 pt-6">
                  {c.avatarUrl ? (
                    <img src={c.avatarUrl} alt="" className="h-11 w-11 shrink-0 rounded-full border border-border object-cover" />
                  ) : (
                    <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-secondary text-sm font-semibold text-muted-foreground">
                      {c.name.charAt(0).toUpperCase()}
                    </div>
                  )}
                  <div className="flex min-w-0 flex-1 flex-col gap-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate font-semibold">{c.name}</span>
                      <StatusBadge status={c.status} />
                    </div>
                    <p className="line-clamp-2 text-sm text-muted-foreground">{c.tagline ?? t.dashboard.noTagline}</p>
                    <div className="mt-1 flex items-center gap-1 text-xs font-medium text-primary opacity-0 transition-opacity group-hover:opacity-100">
                      {c.status === "DRAFT" ? t.dashboard.continueSetup : t.dashboard.openWorkspace} <ArrowRight className="h-3 w-3 rtl:rotate-180" />
                    </div>
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        )}
      </div>
    </AppShell>
  );
}

function StatusBadge({ status }: { status: string }) {
  const { label } = useI18n();
  const variant = status === "ACTIVE" ? "success" : status === "BUILDING" ? "warning" : status === "ARCHIVED" ? "outline" : "secondary";
  return <Badge variant={variant}>{label("status", status)}</Badge>;
}

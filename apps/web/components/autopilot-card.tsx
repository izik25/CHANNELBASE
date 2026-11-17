"use client";

import Link from "next/link";
import { useEffect } from "react";
import { Bot, AlertTriangle } from "lucide-react";
import type { AutopilotEpisodeRef, AutopilotStatus } from "@channelbase/shared";
import { useApiData } from "@/lib/hooks";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { useI18n } from "@/lib/i18n/provider";

const REFRESH_MS = 60_000;
const DUE_REFRESH_MS = 5_000;

/** What autopilot is doing for the channel, plus anything that's waiting for the creator. */
export function AutopilotCard({ channelId }: { channelId: string }) {
  const { t, f, rich, formatDate } = useI18n();
  const a = t.autopilot;
  const { data, loading, reload } = useApiData<{ autopilot: AutopilotStatus }>(`/channels/${channelId}/autopilot`);

  // A video that's due starts within seconds now, so check often until it shows up as producing.
  const due = data?.autopilot.state === "WAITING" && (!data.autopilot.nextVideoAt || new Date(data.autopilot.nextVideoAt).getTime() <= Date.now());
  useEffect(() => {
    const timer = setInterval(reload, due ? DUE_REFRESH_MS : REFRESH_MS);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [channelId, due]);

  if (loading && !data) return <Skeleton className="h-28" />;
  if (!data) return null;
  const s = data.autopilot;
  const on = s.mode === "AUTOPILOT";
  const settingsHref = `/channels/${channelId}/settings`;
  const when = (iso: string | null) => {
    if (!iso || new Date(iso).getTime() <= Date.now()) return a.soon;
    return formatDate(iso, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
  };
  const link = (href: string, text: string) => (
    <Link href={href} className="font-medium text-primary hover:underline">
      {text}
    </Link>
  );

  let line: React.ReactNode;
  switch (s.state) {
    case "OFF":
      line = rich(a.off, { settings: link(settingsHref, a.turnOn) });
      break;
    case "NOT_READY":
      line = a.notReady;
      break;
    case "NEEDS_PLAN":
      line = rich(a.needsPlan, { plan: link("/profile", t.shell.choosePlan) });
      break;
    case "NEEDS_YOUTUBE":
      line = rich(a.needsYoutube, { youtube: link(`/channels/${channelId}/youtube`, a.connectYoutube) });
      break;
    case "PRODUCING":
      line = s.producing ? rich(a.producing, { title: link(`/episodes/${s.producing.id}`, s.producing.title) }) : a.producingGeneric;
      break;
    case "WAITING":
      line = f(a.waiting, { when: when(s.nextVideoAt) });
      break;
    case "QUOTA_USED":
      line = f(a.quotaUsed, { date: s.nextVideoAt ? formatDate(s.nextVideoAt) : "" });
      break;
    case "ON_HOLD":
      line = a.onHold;
      break;
  }

  const attention: { label: string; items: AutopilotEpisodeRef[] }[] = [
    { label: a.heldForReview, items: s.heldForReview },
    { label: a.publishFailed, items: s.publishFailed },
    { label: a.productionFailed, items: s.productionFailed },
  ].filter((group) => group.items.length > 0);

  const blocked = s.state === "NEEDS_PLAN" || s.state === "NEEDS_YOUTUBE";

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between gap-3 space-y-0">
        <CardTitle className="flex items-center gap-2">
          <Bot className="h-5 w-5" />
          {a.title}
        </CardTitle>
        <Badge variant={!on ? "secondary" : blocked ? "warning" : "success"}>{on ? (blocked ? a.badgeWaiting : a.badgeOn) : a.badgeOff}</Badge>
      </CardHeader>
      <CardContent className="flex flex-col gap-3 text-sm">
        <p>{line}</p>
        {on && s.quota && <p className="text-xs text-muted-foreground">{f(a.quota, { used: s.quota.used, limit: s.quota.limit, date: formatDate(s.quota.periodEnd) })}</p>}
        {attention.map((group) => (
          <div key={group.label} className="rounded-lg border border-accent/40 bg-accent/5 p-3">
            <p className="mb-1 flex items-center gap-1.5 font-medium">
              <AlertTriangle className="h-4 w-4 text-accent" />
              {group.label}
            </p>
            <ul className="flex flex-col gap-0.5 ps-6">
              {group.items.map((ep) => (
                <li key={ep.id}>{link(`/episodes/${ep.id}`, ep.title)}</li>
              ))}
            </ul>
          </div>
        ))}
      </CardContent>
    </Card>
  );
}

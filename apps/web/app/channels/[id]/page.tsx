"use client";

import { useParams, useRouter } from "next/navigation";
import Link from "next/link";
import { Film, Palette, Users, CalendarDays, Clapperboard, PlayCircle } from "lucide-react";
import { useApiData } from "@/lib/hooks";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Badge } from "@/components/ui/badge";
import { useI18n } from "@/lib/i18n/provider";
import { useAuth } from "@/lib/auth-context";
import { AutopilotCard } from "@/components/autopilot-card";

interface Episode {
  id: string;
  title: string;
  status: string;
  format: string;
  targetPublishDate: string | null;
  updatedAt: string;
}

interface ContentResponse {
  episodes: Episode[];
}

const IN_PRODUCTION_STATUSES = new Set(["SCRIPTING", "SCRIPT_REVIEW", "SCENE_BREAKDOWN", "ASSET_GENERATION", "VOICE_GENERATION", "VIDEO_GENERATION", "ASSEMBLY", "QUALITY_REVIEW"]);

export default function ChannelOverviewPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const { t, f, label, formatDate } = useI18n();
  const o = t.overview;
  const { data: content, loading } = useApiData<ContentResponse>(`/channels/${params.id}/content`);
  // The plan's video allowance is per account, the same number the header shows.
  const { user } = useAuth();
  const quota = user?.videoQuota ?? null;

  const episodes = content?.episodes ?? [];
  const inProduction = episodes.filter((e) => IN_PRODUCTION_STATUSES.has(e.status));
  const scheduled = episodes.filter((e) => e.status === "SCHEDULED");
  const published = episodes.filter((e) => e.status === "PUBLISHED");
  const nextPlanned = episodes
    .filter((e) => e.targetPublishDate)
    .sort((a, b) => new Date(a.targetPublishDate!).getTime() - new Date(b.targetPublishDate!).getTime())[0];

  return (
    <div className="flex flex-col gap-6">
      <AutopilotCard channelId={params.id} />

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <StatCard icon={<PlayCircle className="h-4 w-4" />} label={o.inProduction} value={loading ? undefined : inProduction.length} />
        <StatCard icon={<CalendarDays className="h-4 w-4" />} label={o.scheduled} value={loading ? undefined : scheduled.length} />
        <StatCard icon={<Film className="h-4 w-4" />} label={o.published} value={loading ? undefined : published.length} />
        <StatCard
          icon={<Clapperboard className="h-4 w-4" />}
          label={o.videosLeft}
          value={
            !user ? undefined : quota ? (
              `${quota.remaining} / ${quota.limit}`
            ) : (
              <Link href="/profile" className="text-base font-medium text-primary hover:underline">
                {t.shell.choosePlan}
              </Link>
            )
          }
        />
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>{o.nextUp}</CardTitle>
          </CardHeader>
          <CardContent>
            {loading ? (
              <Skeleton className="h-16" />
            ) : nextPlanned ? (
              <button onClick={() => router.push(`/episodes/${nextPlanned.id}`)} className="flex w-full items-center justify-between rounded-lg border border-border p-4 text-start hover:bg-secondary/50">
                <div>
                  <p className="font-medium">{nextPlanned.title}</p>
                  <p className="text-xs text-muted-foreground">
                    {label("format", nextPlanned.format)} · {nextPlanned.targetPublishDate ? f(o.target, { date: formatDate(nextPlanned.targetPublishDate) }) : o.unscheduled}
                  </p>
                </div>
                <Badge>{label("status", nextPlanned.status)}</Badge>
              </button>
            ) : (
              <p className="text-sm text-muted-foreground">{o.nothingPlanned}</p>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>{o.quickLinks}</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-2">
            <QuickLink icon={<Palette className="h-4 w-4" />} label={o.brand} href={`/channels/${params.id}/brand`} />
            <QuickLink icon={<Users className="h-4 w-4" />} label={o.characters} href={`/channels/${params.id}/characters`} />
            <QuickLink icon={<CalendarDays className="h-4 w-4" />} label={o.contentPlan} href={`/channels/${params.id}/calendar`} />
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>{o.recentActivity}</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col divide-y divide-border">
          {loading ? (
            <Skeleton className="h-24" />
          ) : episodes.length === 0 ? (
            <p className="py-4 text-sm text-muted-foreground">{o.noEpisodes}</p>
          ) : (
            episodes.slice(0, 6).map((ep) => (
              <button key={ep.id} onClick={() => router.push(`/episodes/${ep.id}`)} className="flex items-center justify-between py-3 text-start hover:opacity-80">
                <div>
                  <p className="text-sm font-medium">{ep.title}</p>
                  <p className="text-xs text-muted-foreground">{label("format", ep.format)}</p>
                </div>
                <Badge variant="secondary">{label("status", ep.status)}</Badge>
              </button>
            ))
          )}
        </CardContent>
      </Card>
    </div>
  );
}

function StatCard({ icon, label, value }: { icon: React.ReactNode; label: string; value?: React.ReactNode }) {
  return (
    <Card>
      <CardContent className="flex flex-col gap-1 pt-6">
        <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
          {icon}
          {label}
        </div>
        {value === undefined ? <Skeleton className="h-7 w-12" /> : <div className="text-2xl font-semibold">{value}</div>}
      </CardContent>
    </Card>
  );
}

function QuickLink({ icon, label, href }: { icon: React.ReactNode; label: string; href: string }) {
  return (
    <a href={href} className="flex items-center gap-2 rounded-lg border border-border p-3 text-sm font-medium transition-colors hover:bg-secondary/50">
      {icon}
      {label}
    </a>
  );
}

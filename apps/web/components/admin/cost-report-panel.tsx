"use client";

import { useState } from "react";
import Link from "next/link";
import { useApiData } from "@/lib/hooks";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { cn, formatDate } from "@/lib/utils";
import type { AdminText } from "@/lib/i18n/admin-text";

const CATEGORIES = ["text", "images", "video", "voice", "music"] as const;
type Breakdown = Record<(typeof CATEGORIES)[number], number>;

interface CostsData {
  currentMonth: string;
  allTimeUsd: number;
  months: { month: string; totalUsd: number; videos: number }[];
  report: {
    period: string;
    totals: { totalUsd: number; videoUsd: number; otherUsd: number; videos: number; avgPerVideoUsd: number | null; breakdown: Breakdown };
    users: { userId: string; email: string | null; role: string | null; videos: number; videoUsd: number; otherUsd: number; totalUsd: number; avgPerVideoUsd: number | null }[];
    videos: { episodeId: string; title: string; channelName: string | null; email: string | null; status: string | null; at: string; breakdown: Breakdown; totalUsd: number }[];
  };
}

const usd = (n: number | null) => (n === null ? "—" : `$${n.toFixed(2)}`);
const MAX_VIDEOS = 300;

/** Estimated provider cost per video, per account (admins on their own row), per month and overall. */
export function CostReportPanel({ a, dateLocale }: { a: AdminText; dateLocale: string }) {
  const c = a.costs;
  const [period, setPeriod] = useState<string | null>(null);
  const { data } = useApiData<CostsData>(`/admin/costs${period ? `?period=${period}` : ""}`, [period]);

  const monthName = (month: string) => new Date(`${month}-01T00:00:00Z`).toLocaleDateString(dateLocale, { month: "long", year: "numeric", timeZone: "UTC" });

  if (!data) return <Skeleton className="h-96" />;
  const { report } = data;
  const selected = period ?? data.currentMonth;
  const monthOptions = data.months.some((m) => m.month === data.currentMonth) ? data.months : [{ month: data.currentMonth, totalUsd: 0, videos: 0 }, ...data.months];

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <label className="flex items-center gap-2 text-sm">
          <span className="text-muted-foreground">{c.period}</span>
          <select
            value={selected}
            onChange={(e) => setPeriod(e.target.value)}
            className="h-9 rounded-md border border-input bg-background px-3 text-sm focus:outline-none focus:ring-2 focus:ring-ring"
          >
            {monthOptions.map((m) => (
              <option key={m.month} value={m.month}>
                {monthName(m.month)}
              </option>
            ))}
            <option value="all">{c.allTime}</option>
          </select>
        </label>
        <p className="text-xs text-muted-foreground">{c.note}</p>
      </div>

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Stat label={c.total} value={usd(report.totals.totalUsd)} />
        <Stat label={c.videos} value={String(report.totals.videos)} />
        <Stat label={c.avgPerVideo} value={usd(report.totals.avgPerVideoUsd)} />
        <Stat label={c.sinceLaunch} value={usd(data.allTimeUsd)} />
      </div>

      <Card>
        <CardContent className="flex flex-wrap gap-x-6 gap-y-2 pt-6 text-sm">
          {CATEGORIES.map((k) => (
            <span key={k}>
              <span className="text-muted-foreground">{c.categories[k]}: </span>
              <span className="font-medium tabular-nums">{usd(report.totals.breakdown[k])}</span>
            </span>
          ))}
          <span title={c.otherHint}>
            <span className="text-muted-foreground">{c.otherSpend}: </span>
            <span className="font-medium tabular-nums">{usd(report.totals.otherUsd)}</span>
          </span>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{c.byUser}</CardTitle>
          <CardDescription>{c.otherHint}</CardDescription>
        </CardHeader>
        <CardContent className="overflow-x-auto">
          {report.users.length === 0 ? (
            <p className="text-sm text-muted-foreground">{c.none}</p>
          ) : (
            <table className="w-full min-w-[640px] text-sm">
              <thead>
                <tr className="border-b border-border text-xs text-muted-foreground">
                  <th className="pb-2 text-start font-medium">{c.account}</th>
                  <th className="pb-2 text-end font-medium">{c.videos}</th>
                  <th className="pb-2 text-end font-medium">{c.videoCost}</th>
                  <th className="pb-2 text-end font-medium">{c.other}</th>
                  <th className="pb-2 text-end font-medium">{c.totalCol}</th>
                  <th className="pb-2 text-end font-medium">{c.avgCol}</th>
                </tr>
              </thead>
              <tbody>
                {report.users.map((u) => (
                  <tr key={u.userId} className="border-b border-border/60 last:border-0">
                    <td className="py-2">
                      {u.email ?? u.userId}
                      {u.role === "ADMIN" && (
                        <Badge variant="outline" className="ms-2">
                          {a.adminBadge}
                        </Badge>
                      )}
                    </td>
                    <td className="py-2 text-end tabular-nums">{u.videos}</td>
                    <td className="py-2 text-end tabular-nums">{usd(u.videoUsd)}</td>
                    <td className="py-2 text-end tabular-nums">{usd(u.otherUsd)}</td>
                    <td className="py-2 text-end font-medium tabular-nums">{usd(u.totalUsd)}</td>
                    <td className="py-2 text-end tabular-nums">{usd(u.avgPerVideoUsd)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{c.byVideo}</CardTitle>
          {report.videos.length >= MAX_VIDEOS && <CardDescription>{c.latestOnly.replace("{n}", String(MAX_VIDEOS))}</CardDescription>}
        </CardHeader>
        <CardContent className="overflow-x-auto">
          {report.videos.length === 0 ? (
            <p className="text-sm text-muted-foreground">{c.none}</p>
          ) : (
            <table className="w-full min-w-[900px] text-sm">
              <thead>
                <tr className="border-b border-border text-xs text-muted-foreground">
                  <th className="pb-2 text-start font-medium">{c.date}</th>
                  <th className="pb-2 text-start font-medium">{c.video}</th>
                  <th className="pb-2 text-start font-medium">{c.account}</th>
                  {CATEGORIES.map((k) => (
                    <th key={k} className="pb-2 text-end font-medium">
                      {c.categories[k]}
                    </th>
                  ))}
                  <th className="pb-2 text-end font-medium">{c.totalCol}</th>
                </tr>
              </thead>
              <tbody>
                {report.videos.map((v) => (
                  <tr key={v.episodeId} className="border-b border-border/60 align-top last:border-0">
                    <td className="whitespace-nowrap py-2 text-muted-foreground">{formatDate(v.at, dateLocale)}</td>
                    <td className="py-2">
                      <Link href={`/episodes/${v.episodeId}`} className="font-medium hover:underline">
                        {v.title}
                      </Link>
                      {v.channelName && <p className="text-xs text-muted-foreground">{v.channelName}</p>}
                    </td>
                    <td className="py-2 text-muted-foreground">{v.email ?? "—"}</td>
                    {CATEGORIES.map((k) => (
                      <td key={k} className={cn("py-2 text-end tabular-nums", v.breakdown[k] === 0 && "text-muted-foreground")}>
                        {usd(v.breakdown[k])}
                      </td>
                    ))}
                    <td className="py-2 text-end font-medium tabular-nums">{usd(v.totalUsd)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{c.byMonth}</CardTitle>
        </CardHeader>
        <CardContent>
          {data.months.length === 0 ? (
            <p className="text-sm text-muted-foreground">{c.none}</p>
          ) : (
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border text-xs text-muted-foreground">
                  <th className="pb-2 text-start font-medium">{c.month}</th>
                  <th className="pb-2 text-end font-medium">{c.videos}</th>
                  <th className="pb-2 text-end font-medium">{c.totalCol}</th>
                </tr>
              </thead>
              <tbody>
                {data.months.map((m) => (
                  <tr
                    key={m.month}
                    onClick={() => setPeriod(m.month)}
                    className={cn("cursor-pointer border-b border-border/60 last:border-0 hover:bg-secondary/50", m.month === selected && "bg-secondary/60")}
                  >
                    <td className="py-2">{monthName(m.month)}</td>
                    <td className="py-2 text-end tabular-nums">{m.videos}</td>
                    <td className="py-2 text-end font-medium tabular-nums">{usd(m.totalUsd)}</td>
                  </tr>
                ))}
                <tr className="border-t border-border font-medium">
                  <td className="pt-2">{c.sinceLaunch}</td>
                  <td className="pt-2 text-end tabular-nums">{data.months.reduce((n, m) => n + m.videos, 0)}</td>
                  <td className="pt-2 text-end tabular-nums">{usd(data.allTimeUsd)}</td>
                </tr>
              </tbody>
            </table>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <Card>
      <CardContent className="pt-6">
        <p className="text-xs text-muted-foreground">{label}</p>
        <p className="mt-1 text-2xl font-bold tabular-nums">{value}</p>
      </CardContent>
    </Card>
  );
}

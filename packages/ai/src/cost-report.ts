import { prisma, Prisma } from "@channelbase/database";
import { costOfUnits, type UnitPrices } from "./spend-guard.js";

/**
 * The admin's cost report: estimated provider spend per video, per account (admins included,
 * each on their own row), per month and overall. Like the spend guard it prices the recorded
 * units (tokens, images, seconds) at the admin's current unit prices, so fixing a price fixes
 * every number here too.
 */

export const COST_CATEGORIES = ["text", "images", "video", "voice", "music"] as const;
export type CostCategory = (typeof COST_CATEGORIES)[number];
export type CostBreakdown = Record<CostCategory, number>;

interface UnitSums {
  inputTokens: number;
  outputTokens: number;
  generatedImages: number;
  generatedVideoSeconds: number;
  generatedAudioSeconds: number;
}

const emptyBreakdown = (): CostBreakdown => ({ text: 0, images: 0, video: 0, voice: 0, music: 0 });
const sum = (b: CostBreakdown) => COST_CATEGORIES.reduce((total, k) => total + b[k], 0);

/** Splits one operation's units into the report's categories. */
function addToBreakdown(target: CostBreakdown, operation: string, units: UnitSums, prices: UnitPrices) {
  const price = (u: Partial<UnitSums>) =>
    costOfUnits({ operation, inputTokens: 0, outputTokens: 0, generatedImages: 0, generatedVideoSeconds: 0, generatedAudioSeconds: 0, ...u }, prices);
  target.text += price({ inputTokens: units.inputTokens, outputTokens: units.outputTokens });
  target.images += price({ generatedImages: units.generatedImages });
  target.video += price({ generatedVideoSeconds: units.generatedVideoSeconds });
  target[operation === "generateMusic" ? "music" : "voice"] += price({ generatedAudioSeconds: units.generatedAudioSeconds });
}

export interface CostReportVideo {
  episodeId: string;
  title: string;
  channelName: string | null;
  userId: string;
  email: string | null;
  status: string | null;
  /** When production started (or the first cost was recorded). */
  at: string;
  breakdown: CostBreakdown;
  totalUsd: number;
}

export interface CostReportUser {
  userId: string;
  email: string | null;
  role: string | null;
  videos: number;
  videoUsd: number;
  /** Spend not tied to a video: channel builds, logos, name ideas, content plans. */
  otherUsd: number;
  totalUsd: number;
  avgPerVideoUsd: number | null;
}

export interface CostReport {
  /** "YYYY-MM", or "all". */
  period: string;
  totals: { totalUsd: number; videoUsd: number; otherUsd: number; videos: number; avgPerVideoUsd: number | null; breakdown: CostBreakdown };
  users: CostReportUser[];
  videos: CostReportVideo[];
}

export interface CostReportMonth {
  month: string;
  totalUsd: number;
  videos: number;
}

/** Parses "YYYY-MM" into its UTC month range; anything else means all time. */
export function costReportRange(period: string): { from?: Date; to?: Date; period: string } {
  const match = /^(\d{4})-(\d{2})$/.exec(period);
  if (!match) return { period: "all" };
  const year = Number(match[1]);
  const month = Number(match[2]) - 1;
  return { from: new Date(Date.UTC(year, month, 1)), to: new Date(Date.UTC(year, month + 1, 1)), period };
}

export async function getCostReport(prices: UnitPrices, period: string, maxVideos = 300): Promise<CostReport> {
  const range = costReportRange(period);
  const createdAt = range.from ? { gte: range.from, lt: range.to } : undefined;
  const rows = await prisma.usageEvent.groupBy({
    by: ["userId", "episodeId", "operation"],
    where: { createdAt },
    _sum: { inputTokens: true, outputTokens: true, generatedImages: true, generatedVideoSeconds: true, generatedAudioSeconds: true },
    _min: { createdAt: true },
  });

  const byVideo = new Map<string, { userId: string; breakdown: CostBreakdown; firstAt: Date }>();
  const byUser = new Map<string, { video: number; other: number; videoIds: Set<string> }>();
  const totalBreakdown = emptyBreakdown();
  let otherUsd = 0;

  for (const row of rows) {
    const units: UnitSums = {
      inputTokens: row._sum.inputTokens ?? 0,
      outputTokens: row._sum.outputTokens ?? 0,
      generatedImages: row._sum.generatedImages ?? 0,
      generatedVideoSeconds: row._sum.generatedVideoSeconds ?? 0,
      generatedAudioSeconds: row._sum.generatedAudioSeconds ?? 0,
    };
    const breakdown = emptyBreakdown();
    addToBreakdown(breakdown, row.operation, units, prices);
    const cost = sum(breakdown);
    const user = byUser.get(row.userId) ?? { video: 0, other: 0, videoIds: new Set<string>() };
    byUser.set(row.userId, user);

    if (row.episodeId) {
      const video = byVideo.get(row.episodeId) ?? { userId: row.userId, breakdown: emptyBreakdown(), firstAt: row._min.createdAt ?? new Date() };
      for (const k of COST_CATEGORIES) {
        video.breakdown[k] += breakdown[k];
        totalBreakdown[k] += breakdown[k];
      }
      if (row._min.createdAt && row._min.createdAt < video.firstAt) video.firstAt = row._min.createdAt;
      byVideo.set(row.episodeId, video);
      user.video += cost;
      user.videoIds.add(row.episodeId);
    } else {
      user.other += cost;
      otherUsd += cost;
      for (const k of COST_CATEGORIES) totalBreakdown[k] += breakdown[k];
    }
  }

  const [users, episodes] = await Promise.all([
    prisma.user.findMany({ where: { id: { in: [...byUser.keys()] } }, select: { id: true, email: true, role: true } }),
    prisma.episode.findMany({
      where: { id: { in: [...byVideo.keys()] } },
      select: { id: true, title: true, status: true, productionStartedAt: true, channel: { select: { name: true } } },
    }),
  ]);
  const userById = new Map(users.map((u) => [u.id, u]));
  const episodeById = new Map(episodes.map((e) => [e.id, e]));

  const videos: CostReportVideo[] = [...byVideo.entries()]
    .map(([episodeId, v]) => {
      const episode = episodeById.get(episodeId);
      return {
        episodeId,
        title: episode?.title ?? "—",
        channelName: episode?.channel.name ?? null,
        userId: v.userId,
        email: userById.get(v.userId)?.email ?? null,
        status: episode?.status ?? null,
        at: (episode?.productionStartedAt ?? v.firstAt).toISOString(),
        breakdown: v.breakdown,
        totalUsd: sum(v.breakdown),
      };
    })
    .sort((a, b) => b.at.localeCompare(a.at));

  const userRows: CostReportUser[] = [...byUser.entries()]
    .map(([userId, u]) => ({
      userId,
      email: userById.get(userId)?.email ?? null,
      role: userById.get(userId)?.role ?? null,
      videos: u.videoIds.size,
      videoUsd: u.video,
      otherUsd: u.other,
      totalUsd: u.video + u.other,
      avgPerVideoUsd: u.videoIds.size ? u.video / u.videoIds.size : null,
    }))
    .sort((a, b) => b.totalUsd - a.totalUsd);

  const videoUsd = videos.reduce((total, v) => total + v.totalUsd, 0);
  return {
    period: range.period,
    totals: {
      totalUsd: videoUsd + otherUsd,
      videoUsd,
      otherUsd,
      videos: videos.length,
      avgPerVideoUsd: videos.length ? videoUsd / videos.length : null,
      breakdown: totalBreakdown,
    },
    users: userRows,
    videos: videos.slice(0, maxVideos),
  };
}

/** Spend and video count for each month that has any recorded usage, newest first. */
export async function getCostReportMonths(prices: UnitPrices): Promise<CostReportMonth[]> {
  const rows = await prisma.$queryRaw<
    { month: string; operation: string; input: bigint | null; output: bigint | null; images: bigint | null; video: number | null; audio: number | null }[]
  >(Prisma.sql`
    SELECT to_char(date_trunc('month', "createdAt"), 'YYYY-MM') AS month, operation,
           SUM("inputTokens")::bigint AS input, SUM("outputTokens")::bigint AS output, SUM("generatedImages")::bigint AS images,
           SUM("generatedVideoSeconds")::float8 AS video, SUM("generatedAudioSeconds")::float8 AS audio
    FROM "UsageEvent"
    GROUP BY 1, 2
  `);
  // Distinct videos per month can't be summed across operations; count them separately.
  const videoCounts = await prisma.$queryRaw<{ month: string; videos: bigint }[]>(Prisma.sql`
    SELECT to_char(date_trunc('month', "createdAt"), 'YYYY-MM') AS month, COUNT(DISTINCT "episodeId")::bigint AS videos
    FROM "UsageEvent"
    GROUP BY 1
  `);
  const months = new Map<string, number>();
  for (const row of rows) {
    const cost = costOfUnits(
      {
        operation: row.operation,
        inputTokens: Number(row.input ?? 0),
        outputTokens: Number(row.output ?? 0),
        generatedImages: Number(row.images ?? 0),
        generatedVideoSeconds: row.video ?? 0,
        generatedAudioSeconds: row.audio ?? 0,
      },
      prices,
    );
    months.set(row.month, (months.get(row.month) ?? 0) + cost);
  }
  const counts = new Map(videoCounts.map((r) => [r.month, Number(r.videos)]));
  return [...months.entries()].map(([month, totalUsd]) => ({ month, totalUsd, videos: counts.get(month) ?? 0 })).sort((a, b) => b.month.localeCompare(a.month));
}

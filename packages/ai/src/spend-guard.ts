import { prisma } from "@channelbase/database";
import { env } from "@channelbase/config";
import { createLogger } from "@channelbase/logger";
import { COST_ESTIMATES_USD } from "./cost-calculator.js";

const log = createLogger("spend-guard");

/**
 * The admin's safety net on real provider spend (OpenAI, Replicate). Once this calendar month's
 * estimated spend reaches a cap, no new video or channel build starts — for everyone (total
 * cap) or for that one account (per-account cap). Work already in progress finishes. Admins get
 * an alert the first time each cap trips in a month.
 *
 * Spend is computed from the units every provider call recorded (tokens, images, seconds of
 * video/audio) times the admin's unit prices, so correcting a price after reading the real
 * bills immediately corrects the month's numbers too.
 */

export interface UnitPrices {
  llmPer1kInputTokens: number;
  llmPer1kOutputTokens: number;
  imagePerGeneration: number;
  videoPerSecond: number;
  voicePerSecond: number;
  musicPerSecond: number;
}

export interface SpendGuardConfig {
  /** Estimated spend across the whole platform per calendar month (UTC); null = no cap. */
  totalMonthlyCapUsd: number | null;
  /** Estimated spend per account per calendar month (UTC); null = no cap. */
  perUserMonthlyCapUsd: number | null;
  /** Where alerts go; empty = every admin account's email. */
  alertEmail: string | null;
  prices: UnitPrices;
}

export type SpendGuardVerdict =
  | { blocked: false }
  | { blocked: true; scope: "TOTAL" | "USER"; spentUsd: number; capUsd: number };

const CONFIG_KEY = "spend-guard";

export const DEFAULT_SPEND_GUARD_CONFIG: SpendGuardConfig = {
  totalMonthlyCapUsd: null,
  perUserMonthlyCapUsd: null,
  alertEmail: null,
  prices: { ...COST_ESTIMATES_USD },
};

export async function getSpendGuardConfig(): Promise<SpendGuardConfig> {
  const row = await prisma.platformSetting.findUnique({ where: { key: CONFIG_KEY } });
  const saved = (row?.value ?? {}) as Partial<SpendGuardConfig>;
  return {
    ...DEFAULT_SPEND_GUARD_CONFIG,
    ...saved,
    prices: { ...DEFAULT_SPEND_GUARD_CONFIG.prices, ...(saved.prices ?? {}) },
  };
}

export async function saveSpendGuardConfig(config: SpendGuardConfig): Promise<SpendGuardConfig> {
  await prisma.platformSetting.upsert({
    where: { key: CONFIG_KEY },
    create: { key: CONFIG_KEY, value: config as never },
    update: { value: config as never },
  });
  return config;
}

export function startOfUtcMonth(now = new Date()): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
}

export interface UsageUnits {
  operation: string;
  inputTokens: number;
  outputTokens: number;
  generatedImages: number;
  generatedVideoSeconds: number;
  generatedAudioSeconds: number;
}

/** What a batch of recorded units cost at the given prices. Music and speech both record audio seconds; the operation tells them apart. */
export function costOfUnits(units: UsageUnits, prices: UnitPrices): number {
  const audioPrice = units.operation === "generateMusic" ? prices.musicPerSecond : prices.voicePerSecond;
  return (
    (units.inputTokens / 1000) * prices.llmPer1kInputTokens +
    (units.outputTokens / 1000) * prices.llmPer1kOutputTokens +
    units.generatedImages * prices.imagePerGeneration +
    units.generatedVideoSeconds * prices.videoPerSecond +
    units.generatedAudioSeconds * audioPrice
  );
}

/** This month's estimated spend: the platform total and each account's share. */
export async function getMonthSpend(prices: UnitPrices, now = new Date()): Promise<{ totalUsd: number; byUser: Map<string, number> }> {
  const rows = await prisma.usageEvent.groupBy({
    by: ["userId", "operation"],
    where: { createdAt: { gte: startOfUtcMonth(now) } },
    _sum: { inputTokens: true, outputTokens: true, generatedImages: true, generatedVideoSeconds: true, generatedAudioSeconds: true },
  });
  const byUser = new Map<string, number>();
  let totalUsd = 0;
  for (const row of rows) {
    const cost = costOfUnits(
      {
        operation: row.operation,
        inputTokens: row._sum.inputTokens ?? 0,
        outputTokens: row._sum.outputTokens ?? 0,
        generatedImages: row._sum.generatedImages ?? 0,
        generatedVideoSeconds: row._sum.generatedVideoSeconds ?? 0,
        generatedAudioSeconds: row._sum.generatedAudioSeconds ?? 0,
      },
      prices,
    );
    totalUsd += cost;
    byUser.set(row.userId, (byUser.get(row.userId) ?? 0) + cost);
  }
  return { totalUsd, byUser };
}

/** Whether new paid work (a video or a channel build) may start for this account right now. */
export async function checkSpendGuard(userId: string, now = new Date()): Promise<SpendGuardVerdict> {
  const config = await getSpendGuardConfig();
  if (config.totalMonthlyCapUsd === null && config.perUserMonthlyCapUsd === null) return { blocked: false };
  const { totalUsd, byUser } = await getMonthSpend(config.prices, now);
  if (config.totalMonthlyCapUsd !== null && totalUsd >= config.totalMonthlyCapUsd) {
    return { blocked: true, scope: "TOTAL", spentUsd: totalUsd, capUsd: config.totalMonthlyCapUsd };
  }
  const userSpend = byUser.get(userId) ?? 0;
  if (config.perUserMonthlyCapUsd !== null && userSpend >= config.perUserMonthlyCapUsd) {
    return { blocked: true, scope: "USER", spentUsd: userSpend, capUsd: config.perUserMonthlyCapUsd };
  }
  return { blocked: false };
}

/**
 * Checks the guard and, when it blocks for the first time this month (per cap, per account for
 * the per-account cap), records it in the audit log and emails the admins. Safe to call on every
 * attempt: the audit log entry is what keeps it to one alert.
 */
export async function enforceSpendGuard(userId: string, now = new Date()): Promise<SpendGuardVerdict> {
  const verdict = await checkSpendGuard(userId, now);
  if (!verdict.blocked) return verdict;

  const action = verdict.scope === "TOTAL" ? "spend_guard.total_cap" : "spend_guard.user_cap";
  const already = await prisma.auditLog.findFirst({
    where: { action, createdAt: { gte: startOfUtcMonth(now) }, ...(verdict.scope === "USER" ? { entityId: userId } : {}) },
    select: { id: true },
  });
  if (already) return verdict;

  await prisma.auditLog.create({
    data: { action, entityType: verdict.scope === "TOTAL" ? "Platform" : "User", entityId: verdict.scope === "TOTAL" ? "platform" : userId, metadata: { spentUsd: verdict.spentUsd, capUsd: verdict.capUsd } },
  });
  log.warn({ scope: verdict.scope, userId, spentUsd: verdict.spentUsd, capUsd: verdict.capUsd }, "spend guard tripped — new productions are paused");
  await sendSpendAlert(verdict, userId).catch((err) => log.error({ err }, "failed to send the spend-guard alert email"));
  return verdict;
}

/** The caps that tripped this month, for the admin panel's banner. */
export async function getTrippedCaps(now = new Date()) {
  return prisma.auditLog.findMany({
    where: { action: { in: ["spend_guard.total_cap", "spend_guard.user_cap"] }, createdAt: { gte: startOfUtcMonth(now) } },
    orderBy: { createdAt: "desc" },
    select: { action: true, entityId: true, metadata: true, createdAt: true },
  });
}

async function sendSpendAlert(verdict: Extract<SpendGuardVerdict, { blocked: true }>, userId: string) {
  if (!env.RESEND_API_KEY) {
    log.warn("spend-guard alert not emailed: RESEND_API_KEY is empty (the admin panel still shows it)");
    return;
  }
  const config = await getSpendGuardConfig();
  const recipients = config.alertEmail
    ? [config.alertEmail]
    : (await prisma.user.findMany({ where: { role: "ADMIN", deletedAt: null }, select: { email: true } })).map((u) => u.email);
  if (recipients.length === 0) return;

  const who =
    verdict.scope === "TOTAL"
      ? "the whole platform"
      : `the account ${(await prisma.user.findUnique({ where: { id: userId }, select: { email: true } }))?.email ?? userId}`;
  const text = [
    `The monthly safety cap was reached for ${who}: estimated spend $${verdict.spentUsd.toFixed(2)} of a $${verdict.capUsd.toFixed(2)} cap.`,
    verdict.scope === "TOTAL" ? "No new videos or channel builds will start for anyone" : "No new videos or channel builds will start for this account",
    "until the cap is raised in the admin panel (Safety cap tab) or the month ends. Work already in progress finishes.",
    `${env.APP_URL}/admin`,
  ].join("\n");
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      from: env.EMAIL_FROM,
      to: recipients,
      subject: "ChannelBase: spend safety cap reached",
      text,
      html: `<p>${text.replace(/\n/g, "<br>")}</p>`,
    }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error(`Resend answered ${response.status}`);
}

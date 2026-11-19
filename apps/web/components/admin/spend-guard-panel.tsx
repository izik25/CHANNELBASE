"use client";

import { useEffect, useState } from "react";
import { AlertTriangle } from "lucide-react";
import { api } from "@/lib/api-client";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Label } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/components/ui/toast";
import { useI18n } from "@/lib/i18n/provider";
import type { AdminText } from "@/lib/i18n/admin-text";

const PRICE_KEYS = ["llmPer1kInputTokens", "llmPer1kOutputTokens", "imagePerGeneration", "videoPerSecond", "voicePerSecond", "musicPerSecond"] as const;
type PriceKey = (typeof PRICE_KEYS)[number];

export interface SpendGuardData {
  config: {
    totalMonthlyCapUsd: number | null;
    planCapsUsd: Record<string, number | null>;
    noPlanMonthlyCapUsd: number | null;
    alertEmail: string | null;
    prices: Record<PriceKey, number>;
  };
  plans: { id: string; name: string; priceUsd: number; videosPerMonth: number }[];
  emailConfigured: boolean;
  month: {
    totalUsd: number;
    users: {
      userId: string;
      email: string | null;
      role: string | null;
      /** Spent since the 1st of the month (UTC). */
      monthUsd: number;
      planName: string | null;
      /** Spent over the period the account's cap counts: its billing period, or the month without a plan. */
      spentUsd: number;
      capUsd: number | null;
      blocked: boolean;
    }[];
  };
  totalBlocked: boolean;
  tripped: { scope: "TOTAL" | "USER"; userId: string | null; at: string }[];
}

const usd = (n: number) => `$${n.toFixed(2)}`;

/** Banner at the top of the admin page while a spend cap is stopping new productions. */
export function SpendGuardBanner({ data, a }: { data: SpendGuardData | null; a: AdminText }) {
  if (!data) return null;
  const blockedUsers = data.month.users.filter((u) => u.blocked);
  if (!data.totalBlocked && blockedUsers.length === 0) return null;
  return (
    <div className="mb-6 flex items-start gap-3 rounded-lg border border-destructive/40 bg-destructive/10 p-4 text-sm">
      <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-destructive" />
      <div>
        <p className="font-medium">{data.totalBlocked ? a.spend.bannerTotal : a.spend.bannerUsers.replace("{n}", String(blockedUsers.length))}</p>
        <p className="text-muted-foreground">{a.spend.bannerHint}</p>
      </div>
    </div>
  );
}

export function SpendGuardPanel({ data, reload, a }: { data: SpendGuardData | null; reload: () => void; a: AdminText }) {
  const { toast } = useToast();
  const { errorMessage } = useI18n();
  const [total, setTotal] = useState("");
  const [planCaps, setPlanCaps] = useState<Record<string, string>>({});
  const [noPlan, setNoPlan] = useState("");
  const [alertEmail, setAlertEmail] = useState("");
  const [prices, setPrices] = useState<Record<PriceKey, string>>({} as Record<PriceKey, string>);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!data) return;
    setTotal(data.config.totalMonthlyCapUsd?.toString() ?? "");
    setPlanCaps(Object.fromEntries(data.plans.map((p) => [p.id, data.config.planCapsUsd[p.id]?.toString() ?? ""])));
    setNoPlan(data.config.noPlanMonthlyCapUsd?.toString() ?? "");
    setAlertEmail(data.config.alertEmail ?? "");
    setPrices(Object.fromEntries(PRICE_KEYS.map((k) => [k, String(data.config.prices[k])])) as Record<PriceKey, string>);
  }, [data]);

  if (!data) return <Skeleton className="h-96" />;

  const cap = (v: string) => (v.trim() === "" ? null : Number(v));
  const plans = data.plans;
  async function save() {
    setSaving(true);
    try {
      await api.patch("/admin/spend-guard", {
        totalMonthlyCapUsd: cap(total),
        planCapsUsd: Object.fromEntries(plans.map((p) => [p.id, cap(planCaps[p.id] ?? "")])),
        noPlanMonthlyCapUsd: cap(noPlan),
        alertEmail: alertEmail.trim() || null,
        prices: Object.fromEntries(PRICE_KEYS.map((k) => [k, Number(prices[k] || 0)])),
      });
      toast({ title: a.spend.saved, variant: "success" });
      reload();
    } catch (err) {
      toast({ title: a.spend.saveFailed, description: errorMessage(err), variant: "destructive" });
    } finally {
      setSaving(false);
    }
  }

  const totalCap = data.config.totalMonthlyCapUsd;

  return (
    <div className="flex flex-col gap-6">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            {a.spend.thisMonth}
            {data.totalBlocked ? <Badge variant="destructive">{a.spend.paused}</Badge> : <Badge variant="success">{a.spend.running}</Badge>}
          </CardTitle>
          <CardDescription>{a.spend.estimateNote}</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <div>
            <div className="mb-1 flex justify-between text-sm">
              <span>{a.spend.total}</span>
              <span className="font-medium">
                {usd(data.month.totalUsd)}
                {totalCap !== null && <span className="text-muted-foreground"> / {usd(totalCap)}</span>}
              </span>
            </div>
            {totalCap !== null && <Progress value={Math.min(100, (data.month.totalUsd / totalCap) * 100)} className="rtl:-scale-x-100" />}
          </div>
          {data.month.users.length === 0 ? (
            <p className="text-sm text-muted-foreground">{a.spend.noSpend}</p>
          ) : (
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border text-start text-xs text-muted-foreground">
                  <th className="pb-2 text-start font-medium">{a.cols.customer}</th>
                  <th className="pb-2 text-start font-medium">{a.cols.plan}</th>
                  <th className="pb-2 text-end font-medium">{a.spend.spent}</th>
                  <th className="pb-2 text-end font-medium">{a.spend.againstCap}</th>
                  <th className="pb-2 text-end font-medium" />
                </tr>
              </thead>
              <tbody>
                {data.month.users.map((u) => (
                  <tr key={u.userId} className="border-b border-border/60 last:border-0">
                    <td className="py-2">
                      {u.email ?? u.userId}
                      {u.role === "ADMIN" && (
                        <Badge variant="outline" className="ms-2">
                          {a.adminBadge}
                        </Badge>
                      )}
                    </td>
                    <td className="py-2 text-muted-foreground">{u.planName ?? a.spend.noPlan}</td>
                    <td className="py-2 text-end tabular-nums">{usd(u.monthUsd)}</td>
                    <td className="py-2 text-end tabular-nums">
                      {usd(u.spentUsd)}
                      <span className="text-muted-foreground"> / {u.capUsd !== null ? usd(u.capUsd) : a.spend.noCap}</span>
                    </td>
                    <td className="py-2 text-end">{u.blocked && <Badge variant="destructive">{a.spend.paused}</Badge>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{a.spend.capsTitle}</CardTitle>
          <CardDescription>{a.spend.capsDesc}</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <Field id="cap-total" label={a.spend.totalCap} value={total} onChange={setTotal} placeholder={a.spend.noCap} />

          <div>
            <p className="mb-1 text-sm font-medium">{a.spend.planCapsTitle}</p>
            <p className="mb-3 text-xs text-muted-foreground">{a.spend.planCapsDesc}</p>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-border text-xs text-muted-foreground">
                    <th className="pb-2 text-start font-medium">{a.cols.plan}</th>
                    <th className="pb-2 text-end font-medium">{a.spend.planPrice}</th>
                    <th className="pb-2 text-end font-medium">{a.spend.planVideos}</th>
                    <th className="pb-2 ps-4 text-start font-medium">{a.spend.planCap}</th>
                    <th className="pb-2 text-end font-medium">{a.spend.perVideoAtCap}</th>
                  </tr>
                </thead>
                <tbody>
                  {data.plans.map((p) => {
                    const value = planCaps[p.id] ?? "";
                    const capNumber = value.trim() === "" ? null : Number(value);
                    return (
                      <tr key={p.id} className="border-b border-border/60 last:border-0">
                        <td className="py-2 font-medium">{p.name}</td>
                        <td className="py-2 text-end tabular-nums">{usd(p.priceUsd)}</td>
                        <td className="py-2 text-end tabular-nums">{p.videosPerMonth}</td>
                        <td className="py-2 ps-4">
                          <Input
                            aria-label={`${a.spend.planCap}: ${p.name}`}
                            type="number"
                            min={0}
                            step="1"
                            inputMode="decimal"
                            value={value}
                            onChange={(e) => setPlanCaps((c) => ({ ...c, [p.id]: e.target.value }))}
                            placeholder={a.spend.noCap}
                            className="max-w-32"
                          />
                        </td>
                        <td className="py-2 text-end tabular-nums text-muted-foreground">{capNumber !== null && Number.isFinite(capNumber) ? usd(capNumber / p.videosPerMonth) : "—"}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          <Field id="cap-no-plan" label={a.spend.noPlanCap} value={noPlan} onChange={setNoPlan} placeholder={a.spend.noCap} />
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="alert-email">{a.spend.alertEmail}</Label>
            <Input id="alert-email" type="email" value={alertEmail} onChange={(e) => setAlertEmail(e.target.value)} placeholder={a.spend.alertEmailPlaceholder} className="max-w-sm" />
            {!data.emailConfigured && <p className="text-xs text-accent">{a.spend.emailOff}</p>}
          </div>

          <div>
            <p className="mb-1 text-sm font-medium">{a.spend.pricesTitle}</p>
            <p className="mb-3 text-xs text-muted-foreground">{a.spend.pricesDesc}</p>
            <div className="grid gap-4 sm:grid-cols-3">
              {PRICE_KEYS.map((k) => (
                <Field key={k} id={`price-${k}`} label={a.spend.prices[k]} value={prices[k] ?? ""} onChange={(v) => setPrices((p) => ({ ...p, [k]: v }))} step="0.0001" />
              ))}
            </div>
          </div>

          <Button onClick={save} loading={saving} className="self-start">
            {a.spend.save}
          </Button>
        </CardContent>
      </Card>
    </div>
  );
}

function Field({ id, label, value, onChange, placeholder, step = "1" }: { id: string; label: string; value: string; onChange: (v: string) => void; placeholder?: string; step?: string }) {
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Input id={id} type="number" min={0} step={step} inputMode="decimal" value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} className="max-w-48" />
    </div>
  );
}

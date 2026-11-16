"use client";

import { useEffect, useState } from "react";
import { ArrowUpCircle, Check } from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import { useApiData } from "@/lib/hooks";
import { api } from "@/lib/api-client";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/components/ui/toast";
import { PlansDialog, planFeatures, type BillingResponse } from "@/components/plans-dialog";
import { cn } from "@/lib/utils";
import { useI18n } from "@/lib/i18n/provider";

/** Current plan, this period's video usage, upgrade and the plan list. Used by /profile and /settings/billing. */
export function SubscriptionPanel() {
  const { refresh } = useAuth();
  const { toast } = useToast();
  const i18n = useI18n();
  const { t, f, p, formatDate } = i18n;
  const s = t.subscription;
  const { data, reload } = useApiData<BillingResponse>("/billing");
  // undefined = dialog closed, null = open on the plan picker, string = open on that plan's checkout.
  const [dialogPlanId, setDialogPlanId] = useState<string | null | undefined>(undefined);
  const [cancelling, setCancelling] = useState(false);

  // Landing here from a checkout finished in a separate tab (see app/billing/complete).
  useEffect(() => {
    const status = new URLSearchParams(window.location.search).get("checkout");
    if (status === "success") toast({ title: s.paymentReceived, description: s.paymentReceivedDesc, variant: "success" });
    if (status === "cancelled") toast({ title: t.plans.paymentIncomplete, description: s.noCharge });
    // Only on arrival; a language switch shouldn't repeat the toast.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [toast]);

  function changed() {
    reload();
    refresh(); // the header's video counter
  }

  async function cancel() {
    if (!window.confirm(s.cancelConfirm)) return;
    setCancelling(true);
    try {
      await api.post("/billing/cancel");
      toast({ title: s.cancelled, variant: "success" });
      changed();
    } catch (err) {
      toast({ title: s.cancelFailed, description: i18n.errorMessage(err), variant: "destructive" });
    } finally {
      setCancelling(false);
    }
  }

  // Only the first load shows a skeleton; reloads keep the panel (and an open dialog) mounted.
  if (!data) return <Skeleton className="h-96" />;

  const { subscription, videoQuota, plans } = data;
  const currentIndex = subscription ? plans.findIndex((p) => p.id === subscription.planId) : -1;
  // Plans are sorted by price, so the next one up is the upgrade.
  const upgradePlan = subscription?.status === "ACTIVE" ? plans[currentIndex + 1] : undefined;

  return (
    <div className="flex flex-col gap-6">
      <PlansDialog
        open={dialogPlanId !== undefined}
        onOpenChange={(open) => !open && setDialogPlanId(undefined)}
        initialPlanId={dialogPlanId ?? undefined}
        onSubscribed={changed}
      />

      {data.isMockBilling && (
        <p className="text-sm">
          <Badge variant="warning">{s.mockBadge}</Badge>
        </p>
      )}

      <Card className="max-w-xl">
        <CardHeader>
          <CardTitle className="flex items-center justify-between gap-2">
            {subscription ? f(s.planName, { plan: subscription.plan.name }) : s.noPlanYet}
            <span className="flex items-center gap-2">
              {currentIndex >= 0 && (
                <Badge variant="outline">{f(s.planOf, { index: currentIndex + 1, total: plans.length })}</Badge>
              )}
              {subscription?.status === "CANCELED" && <Badge variant="warning">{s.cancelledBadge}</Badge>}
            </span>
          </CardTitle>
          <CardDescription>
            {!subscription
              ? s.freeDesc
              : subscription.status === "ACTIVE"
                ? f(s.renews, { price: `$${Number(subscription.plan.priceUsd).toFixed(0)}`, date: formatDate(subscription.currentPeriodEnd) })
                : f(s.accessUntil, { date: formatDate(subscription.currentPeriodEnd) })}
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          {videoQuota && (
            <div className="flex flex-col gap-2">
              <div className="flex items-baseline justify-between">
                <span className="text-3xl font-bold">
                  {videoQuota.remaining}
                  <span className="ms-1 text-base font-normal text-muted-foreground">{p(s.videosLeftThisMonth, videoQuota.remaining)}</span>
                </span>
                <span className="text-sm font-semibold">{f(s.used, { used: videoQuota.used, limit: videoQuota.limit })}</span>
              </div>
              <Progress value={Math.min(100, (videoQuota.used / videoQuota.limit) * 100)} />
              <p className="text-xs text-muted-foreground">{f(s.resetNote, { date: formatDate(videoQuota.periodEnd) })}</p>
            </div>
          )}
          <div className="flex flex-wrap items-center gap-2">
            {!subscription || subscription.status === "CANCELED" ? (
              <Button onClick={() => setDialogPlanId(null)}>{s.choosePlan}</Button>
            ) : upgradePlan ? (
              <Button onClick={() => setDialogPlanId(upgradePlan.id)}>
                <ArrowUpCircle className="h-4 w-4" />
                {f(s.upgradeTo, { plan: upgradePlan.name, n: upgradePlan.videosPerMonth })}
              </Button>
            ) : (
              <Badge>{s.topPlan}</Badge>
            )}
            {subscription?.status === "ACTIVE" && (
              <Button variant="ghost" size="sm" className="text-muted-foreground" loading={cancelling} onClick={cancel}>
                {s.cancelPlan}
              </Button>
            )}
          </div>
        </CardContent>
      </Card>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        {plans.map((plan) => {
          const active = subscription?.status === "ACTIVE" && subscription.planId === plan.id;
          return (
            <Card key={plan.id} className={cn(active && "border-primary ring-1 ring-primary")}>
              <CardHeader>
                <CardTitle className="flex items-center justify-between">
                  {plan.name}
                  {active && <Badge>{t.plans.current}</Badge>}
                </CardTitle>
                <CardDescription>{p(s.videosPerMonth, plan.videosPerMonth)}</CardDescription>
              </CardHeader>
              <CardContent className="flex flex-col gap-3">
                <p className="text-2xl font-bold">
                  ${Number(plan.priceUsd).toFixed(0)}
                  <span className="text-sm font-normal text-muted-foreground">{t.common.perMonth}</span>
                </p>
                <ul className="flex flex-col gap-1.5 text-sm">
                  {planFeatures(plan, i18n).map((feature) => (
                    <li key={feature} className="flex gap-2">
                      <Check className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
                      {feature}
                    </li>
                  ))}
                </ul>
                <Button variant={active ? "outline" : "default"} disabled={active} onClick={() => setDialogPlanId(plan.id)}>
                  {active ? t.plans.currentPlan : subscription?.status === "ACTIVE" ? f(s.switchTo, { plan: plan.name }) : s.subscribe}
                </Button>
              </CardContent>
            </Card>
          );
        })}
      </div>
    </div>
  );
}

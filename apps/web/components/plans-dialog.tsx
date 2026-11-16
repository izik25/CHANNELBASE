"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowLeft, Check, ExternalLink } from "lucide-react";
import { api, ApiError } from "@/lib/api-client";
import type { VideoQuota } from "@/lib/auth-context";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/components/ui/toast";
import { cn } from "@/lib/utils";
import { useI18n, type I18n } from "@/lib/i18n/provider";
import { trackBeginCheckout, trackPurchase } from "@/lib/analytics";
import { formatUsd, promotionLastDay, type PublicPromotion } from "@/lib/promotion";
import { PlanPrice } from "@/components/plan-price";

export interface Plan {
  id: string;
  name: string;
  priceUsd: string;
  videosPerMonth: number;
  features: string[];
}
export interface BillingResponse {
  plans: Plan[];
  /** The running sale; the API applies it at checkout. */
  promotion: PublicPromotion | null;
  creditBalance: number;
  subscription: {
    planId: string;
    status: "ACTIVE" | "CANCELED";
    currentPeriodEnd: string;
    plan: Plan;
    /** What it renews at (a sale price stays locked in). */
    renewalPriceUsd: number;
  } | null;
  videoQuota: VideoQuota | null;
  isMockBilling: boolean;
}

/** Message the /billing/complete page posts from inside the payment iframe. */
export const CHECKOUT_MESSAGE_TYPE = "channelbase:checkout";

const POPULAR_PLAN_NAME = "Growth";
const CONFIRM_TIMEOUT_MS = 60_000;

/**
 * A plan's feature list in the visitor's language. The database stores the features in English,
 * but every video plan follows the same pattern, so it is rebuilt from `videosPerMonth`.
 */
export function planFeatures(plan: Plan, { t, p }: Pick<I18n, "t" | "p">): string[] {
  if (!plan.videosPerMonth) return plan.features;
  const perWeek = Math.max(1, Math.round(plan.videosPerMonth / 4));
  return [p(t.plans.featureVideos, plan.videosPerMonth, { perWeek }), t.plans.featureSetup, t.plans.featureCancel];
}

/** True for the API's "pick a plan first" / "out of videos" responses. */
export function isPlanRequiredError(err: unknown): err is ApiError {
  const code = err instanceof ApiError ? (err.details as { code?: string } | undefined)?.code : undefined;
  return code === "SUBSCRIPTION_REQUIRED" || code === "VIDEO_LIMIT_REACHED";
}

type Step = { kind: "plans" } | { kind: "paying"; plan: Plan; checkoutUrl: string } | { kind: "confirming"; plan: Plan };

export function PlansDialog({
  open,
  onOpenChange,
  reason,
  initialPlanId,
  onSubscribed,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Why the dialog opened, e.g. the API's 402 message. */
  reason?: string;
  /** Skip the plan picker and go straight to paying for this plan. */
  initialPlanId?: string;
  onSubscribed?: () => void;
}) {
  const { toast } = useToast();
  const i18n = useI18n();
  const { t, f, p } = i18n;
  const [billing, setBilling] = useState<BillingResponse | null>(null);
  const [step, setStep] = useState<Step>({ kind: "plans" });
  const [startingPlanId, setStartingPlanId] = useState<string | null>(null);
  // Callers pass inline callbacks; refs keep the polling effect below from restarting on every render.
  const callbacks = useRef({ onOpenChange, onSubscribed });
  // The amount the API set for each checkout (sale price or regular), for ads/analytics values.
  const charged = useRef<Record<string, number>>({});
  const chargedPrice = (plan: Plan) => charged.current[plan.id] ?? Number(plan.priceUsd);
  callbacks.current = { onOpenChange, onSubscribed };

  const finish = useCallback(
    (plan: Plan) => {
      // Reached once per completed checkout (mock completion, or the poll seeing the plan ACTIVE).
      trackPurchase({ ...plan, priceUsd: chargedPrice(plan) });
      toast({ title: f(t.plans.subscribedTitle, { plan: plan.name }), description: p(t.plans.subscribedDesc, plan.videosPerMonth), variant: "success" });
      callbacks.current.onOpenChange(false);
      callbacks.current.onSubscribed?.();
    },
    [toast, t, f, p],
  );

  const checkout = useCallback(
    async (plan: Plan) => {
      setStartingPlanId(plan.id);
      try {
        const result = await api.post<{ checkoutUrl: string; completed: boolean; priceUsd: number }>("/billing/checkout", { planId: plan.id });
        charged.current[plan.id] = result.priceUsd;
        trackBeginCheckout({ ...plan, priceUsd: result.priceUsd });
        if (result.completed) finish(plan);
        else setStep({ kind: "paying", plan, checkoutUrl: result.checkoutUrl });
      } catch (err) {
        toast({ title: t.plans.checkoutFailed, description: i18n.errorMessage(err), variant: "destructive" });
      } finally {
        setStartingPlanId(null);
      }
    },
    [finish, toast, t, i18n],
  );

  useEffect(() => {
    if (!open) {
      setStep({ kind: "plans" });
      return;
    }
    let cancelled = false;
    api.get<BillingResponse>("/billing").then((res) => {
      if (cancelled) return;
      setBilling(res);
      const initial = initialPlanId && res.plans.find((p) => p.id === initialPlanId);
      if (initial) checkout(initial);
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initialPlanId]);

  // The payment page redirects its iframe to /billing/complete, which reports the outcome here.
  useEffect(() => {
    if (step.kind !== "paying") return;
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin || event.data?.type !== CHECKOUT_MESSAGE_TYPE) return;
      if (event.data.status === "success") {
        setStep({ kind: "confirming", plan: step.plan });
      } else {
        toast({ title: t.plans.paymentIncomplete, description: t.plans.paymentIncompleteDesc });
        setStep({ kind: "plans" });
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [step, toast, t]);

  // The plan is only active once PayPlus's server-to-server callback lands, which can trail
  // the redirect. Polling while paying also covers checkouts finished in a separate tab.
  useEffect(() => {
    if (step.kind === "plans") return;
    const plan = step.plan;
    const startedAt = Date.now();
    const interval = setInterval(async () => {
      const res = await api.get<BillingResponse>("/billing").catch(() => null);
      if (res?.subscription?.status === "ACTIVE" && res.subscription.planId === plan.id) {
        clearInterval(interval);
        finish(plan);
      } else if (step.kind === "confirming" && Date.now() - startedAt > CONFIRM_TIMEOUT_MS) {
        clearInterval(interval);
        toast({
          title: t.plans.stillActivatingTitle,
          description: t.plans.stillActivatingDesc,
        });
        callbacks.current.onOpenChange(false);
      }
    }, step.kind === "confirming" ? 2000 : 4000);
    return () => clearInterval(interval);
  }, [step, finish, toast, t]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92vh] max-w-3xl overflow-y-auto">
        {step.kind === "plans" && (
          <>
            <DialogHeader>
              <DialogTitle className="text-xl font-bold">{t.plans.title}</DialogTitle>
              <DialogDescription className="text-sm text-muted-foreground">
                {reason ?? t.plans.defaultReason}
              </DialogDescription>
            </DialogHeader>
            {!billing ? (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                {Array.from({ length: 3 }).map((_, i) => (
                  <Skeleton key={i} className="h-64" />
                ))}
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                {billing.plans.map((plan) => {
                  const current = billing.subscription?.status === "ACTIVE" && billing.subscription.planId === plan.id;
                  const popular = plan.name === POPULAR_PLAN_NAME;
                  return (
                    <div key={plan.id} className={cn("flex flex-col gap-3 rounded-xl border border-border p-4", popular && "border-primary ring-1 ring-primary")}>
                      <div className="flex items-center justify-between">
                        <p className="font-semibold">{plan.name}</p>
                        {current ? <Badge>{t.plans.current}</Badge> : popular && <Badge>{t.plans.mostPopular}</Badge>}
                      </div>
                      <PlanPrice priceUsd={plan.priceUsd} promotion={billing.promotion} className="text-3xl" />
                      <ul className="flex flex-1 flex-col gap-1.5 text-sm">
                        {planFeatures(plan, i18n).map((feature) => (
                          <li key={feature} className="flex gap-2">
                            <Check className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
                            {feature}
                          </li>
                        ))}
                      </ul>
                      <Button
                        variant={popular ? "default" : "outline"}
                        disabled={current || (startingPlanId !== null && startingPlanId !== plan.id)}
                        loading={startingPlanId === plan.id}
                        onClick={() => checkout(plan)}
                      >
                        {current ? t.plans.currentPlan : f(t.plans.choose, { plan: plan.name })}
                      </Button>
                    </div>
                  );
                })}
              </div>
            )}
            {billing?.promotion && (
              <p className="mt-3 text-sm font-medium text-primary">
                {f(t.promo.note, { percent: billing.promotion.percentOff, date: promotionLastDay(billing.promotion, i18n.locale) })}
              </p>
            )}
            {billing?.isMockBilling && <p className="mt-3 text-xs text-muted-foreground">{t.plans.mockNote}</p>}
          </>
        )}

        {step.kind === "paying" && (
          <>
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2 text-lg font-bold">
                <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => setStep({ kind: "plans" })} aria-label={t.plans.backToPlans}>
                  <ArrowLeft className="h-4 w-4 rtl:rotate-180" />
                </Button>
                {step.plan.name} · {formatUsd(chargedPrice(step.plan))}
                {t.common.perMonth}
              </DialogTitle>
              <DialogDescription className="text-sm text-muted-foreground">{t.plans.securePayment}</DialogDescription>
            </DialogHeader>
            <iframe src={step.checkoutUrl} title={t.plans.iframeTitle} className="h-[600px] max-h-[65vh] w-full rounded-lg border border-border bg-white" allow="payment" />
            <a href={step.checkoutUrl} target="_blank" rel="noopener noreferrer" className="mt-2 inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
              {t.plans.openNewTab} <ExternalLink className="h-3 w-3" />
            </a>
          </>
        )}

        {step.kind === "confirming" && (
          <div className="flex flex-col items-center gap-3 py-12 text-center">
            <span className="h-8 w-8 animate-spin rounded-full border-2 border-primary border-t-transparent" />
            <p className="font-semibold">{f(t.plans.activating, { plan: step.plan.name })}</p>
            <p className="text-sm text-muted-foreground">{t.plans.activatingDesc}</p>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

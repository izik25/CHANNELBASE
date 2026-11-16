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

export interface Plan {
  id: string;
  name: string;
  priceUsd: string;
  videosPerMonth: number;
  features: string[];
}
export interface BillingResponse {
  plans: Plan[];
  creditBalance: number;
  subscription: { planId: string; status: "ACTIVE" | "CANCELED"; currentPeriodEnd: string; plan: Plan } | null;
  videoQuota: VideoQuota | null;
  isMockBilling: boolean;
}

/** Message the /billing/complete page posts from inside the payment iframe. */
export const CHECKOUT_MESSAGE_TYPE = "channelbase:checkout";

const POPULAR_PLAN_NAME = "Growth";
const CONFIRM_TIMEOUT_MS = 60_000;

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
  const [billing, setBilling] = useState<BillingResponse | null>(null);
  const [step, setStep] = useState<Step>({ kind: "plans" });
  const [startingPlanId, setStartingPlanId] = useState<string | null>(null);
  // Callers pass inline callbacks; refs keep the polling effect below from restarting on every render.
  const callbacks = useRef({ onOpenChange, onSubscribed });
  callbacks.current = { onOpenChange, onSubscribed };

  const finish = useCallback(
    (plan: Plan) => {
      toast({ title: `You're on the ${plan.name} plan`, description: `${plan.videosPerMonth} videos a month are ready to produce.`, variant: "success" });
      callbacks.current.onOpenChange(false);
      callbacks.current.onSubscribed?.();
    },
    [toast],
  );

  const checkout = useCallback(
    async (plan: Plan) => {
      setStartingPlanId(plan.id);
      try {
        const result = await api.post<{ checkoutUrl: string; completed: boolean }>("/billing/checkout", { planId: plan.id });
        if (result.completed) finish(plan);
        else setStep({ kind: "paying", plan, checkoutUrl: result.checkoutUrl });
      } catch (err) {
        toast({ title: "Couldn't open checkout", description: err instanceof Error ? err.message : undefined, variant: "destructive" });
      } finally {
        setStartingPlanId(null);
      }
    },
    [finish, toast],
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
        toast({ title: "Payment wasn't completed", description: "No charge was made. You can pick a plan again." });
        setStep({ kind: "plans" });
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [step, toast]);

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
          title: "Payment received, still activating",
          description: "Your plan will appear on the Billing page within a few minutes. Contact support if it doesn't.",
        });
        callbacks.current.onOpenChange(false);
      }
    }, step.kind === "confirming" ? 2000 : 4000);
    return () => clearInterval(interval);
  }, [step, finish, toast]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92vh] max-w-3xl overflow-y-auto">
        {step.kind === "plans" && (
          <>
            <DialogHeader>
              <DialogTitle className="text-xl font-bold">Choose a plan to start producing</DialogTitle>
              <DialogDescription className="text-sm text-muted-foreground">
                {reason ?? "Channel setup, branding and planning are free. A plan covers the videos you produce each month."}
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
                        {current ? <Badge>Current</Badge> : popular && <Badge>Most popular</Badge>}
                      </div>
                      <p className="text-3xl font-bold">
                        ${Number(plan.priceUsd).toFixed(0)}
                        <span className="text-sm font-normal text-muted-foreground">/mo</span>
                      </p>
                      <ul className="flex flex-1 flex-col gap-1.5 text-sm">
                        {plan.features.map((feature) => (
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
                        {current ? "Current plan" : `Choose ${plan.name}`}
                      </Button>
                    </div>
                  );
                })}
              </div>
            )}
            {billing?.isMockBilling && <p className="mt-3 text-xs text-muted-foreground">Mock billing: choosing a plan activates it without a payment.</p>}
          </>
        )}

        {step.kind === "paying" && (
          <>
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2 text-lg font-bold">
                <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => setStep({ kind: "plans" })} aria-label="Back to plans">
                  <ArrowLeft className="h-4 w-4" />
                </Button>
                {step.plan.name} · ${Number(step.plan.priceUsd).toFixed(0)}/mo
              </DialogTitle>
              <DialogDescription className="text-sm text-muted-foreground">Secure payment by PayPlus. Renews monthly, cancel anytime.</DialogDescription>
            </DialogHeader>
            <iframe src={step.checkoutUrl} title="PayPlus payment" className="h-[600px] max-h-[65vh] w-full rounded-lg border border-border bg-white" allow="payment" />
            <a href={step.checkoutUrl} target="_blank" rel="noopener noreferrer" className="mt-2 inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
              Payment page not loading? Open it in a new tab <ExternalLink className="h-3 w-3" />
            </a>
          </>
        )}

        {step.kind === "confirming" && (
          <div className="flex flex-col items-center gap-3 py-12 text-center">
            <span className="h-8 w-8 animate-spin rounded-full border-2 border-primary border-t-transparent" />
            <p className="font-semibold">Activating your {step.plan.name} plan…</p>
            <p className="text-sm text-muted-foreground">Payment went through. This usually takes a few seconds.</p>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

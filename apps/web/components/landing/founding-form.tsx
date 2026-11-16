"use client";

import { useState } from "react";
import { CheckCircle2 } from "lucide-react";
import { api, ApiError } from "@/lib/api-client";
import { confirmLead, leadTracking } from "@/lib/analytics";
import { useI18n } from "@/lib/i18n/provider";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/**
 * Founding 100 waitlist. Collects emails only.
 * TODO(owner-confirm): founding offer terms. Don't show a discounted price, struck-through price or
 * coupon here, and don't change checkout, until the owner confirms the offer and billing supports it.
 */
export function FoundingForm({ getPrompt }: { getPrompt: () => string }) {
  const { t, locale } = useI18n();
  const l = t.landing;
  const [email, setEmail] = useState("");
  const [status, setStatus] = useState<"idle" | "sending" | "joined" | "already">("idle");
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    const value = email.trim();
    if (!EMAIL_PATTERN.test(value)) {
      setError(l.foundingInvalid);
      return;
    }
    setError(null);
    setStatus("sending");
    const tracking = leadTracking();
    try {
      const prompt = getPrompt().trim();
      const result = await api.post<{ ok: boolean; alreadyJoined: boolean }>("/waitlist", {
        email: value,
        source: "founding_100",
        prompt: prompt.length >= 10 ? prompt : undefined,
        locale,
        tracking,
      });
      if (!result.alreadyJoined) confirmLead(tracking);
      setStatus(result.alreadyJoined ? "already" : "joined");
    } catch (err) {
      setStatus("idle");
      setError(err instanceof ApiError && err.status === 400 ? l.foundingInvalid : l.foundingFailed);
    }
  }

  if (status === "joined" || status === "already") {
    return (
      <p role="status" className="flex items-start gap-2 rounded-lg bg-success/10 p-4 text-sm text-foreground">
        <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-success" aria-hidden />
        {status === "joined" ? l.foundingSuccess : l.foundingAlready}
      </p>
    );
  }

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-2">
      <Label htmlFor="founding-email">{l.foundingEmailLabel}</Label>
      <div className="flex flex-col gap-2 sm:flex-row">
        <Input
          id="founding-email"
          type="email"
          dir="ltr"
          autoComplete="email"
          required
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder={l.foundingEmailPlaceholder}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? "founding-error" : "founding-fine"}
          className="sm:flex-1"
        />
        <Button type="submit" loading={status === "sending"}>
          {l.foundingSubmit}
        </Button>
      </div>
      {error ? (
        <p id="founding-error" role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : (
        <p id="founding-fine" className="text-xs text-muted-foreground">
          {l.foundingFine}
        </p>
      )}
    </form>
  );
}

"use client";

import { useState } from "react";
import { MailWarning } from "lucide-react";
import { api } from "@/lib/api-client";
import { useAuth } from "@/lib/auth-context";
import { useI18n } from "@/lib/i18n/provider";
import { Button } from "@/components/ui/button";

/** Shown until the account's email is confirmed; building and producing need it (API: requireVerifiedEmail). */
export function VerifyEmailBanner() {
  const { user } = useAuth();
  const { t, f, locale, errorMessage } = useI18n();
  const v = t.verifyEmail;
  const [status, setStatus] = useState<"idle" | "sending" | "sent">("idle");
  const [error, setError] = useState<string | null>(null);

  if (!user || user.emailVerified) return null;

  async function resend() {
    setStatus("sending");
    setError(null);
    try {
      await api.post("/auth/resend-verification", { locale });
      setStatus("sent");
    } catch (err) {
      setError(errorMessage(err));
      setStatus("idle");
    }
  }

  return (
    <div role="status" className="mb-6 flex flex-col gap-3 rounded-lg border border-accent/40 bg-accent/10 p-4 text-sm sm:flex-row sm:items-center sm:justify-between">
      <div className="flex items-start gap-2">
        <MailWarning className="mt-0.5 h-4 w-4 shrink-0 text-accent" aria-hidden />
        <div>
          <p className="font-medium">{v.bannerTitle}</p>
          <p className="text-muted-foreground">{f(v.bannerBody, { email: user.email })}</p>
          {status === "sent" && <p className="mt-1 text-success">{v.resent}</p>}
          {error && <p className="mt-1 text-destructive">{error}</p>}
        </div>
      </div>
      {status !== "sent" && (
        <Button size="sm" variant="outline" onClick={resend} disabled={status === "sending"}>
          {v.resend}
        </Button>
      )}
    </div>
  );
}

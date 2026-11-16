"use client";

import { useState } from "react";
import Link from "next/link";
import { MailCheck } from "lucide-react";
import { api } from "@/lib/api-client";
import { useAuthProviders } from "@/lib/auth-providers";
import { useI18n } from "@/lib/i18n/provider";
import { LEGAL_CONTACT_EMAIL } from "@/lib/legal";
import { AuthCard } from "@/components/auth-card";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";

export default function ForgotPasswordPage() {
  const { t, f, rich, locale, errorMessage } = useI18n();
  const a = t.auth;
  const providers = useAuthProviders();
  const [email, setEmail] = useState("");
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      await api.post("/auth/forgot-password", { email: email.trim(), locale });
      setSentTo(email.trim());
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }

  const contact = (
    <a href={`mailto:${LEGAL_CONTACT_EMAIL}`} className="font-medium text-primary hover:underline" dir="ltr">
      {LEGAL_CONTACT_EMAIL}
    </a>
  );

  return (
    <AuthCard title={a.forgotTitle} description={sentTo ? undefined : a.forgotDesc}>
      {providers && !providers.passwordReset ? (
        <p className="text-center text-sm text-muted-foreground">{rich(a.resetUnavailable, { email: contact })}</p>
      ) : sentTo ? (
        <p role="status" className="flex items-start gap-2 rounded-lg bg-success/10 p-4 text-sm">
          <MailCheck className="mt-0.5 h-4 w-4 shrink-0 text-success" aria-hidden />
          <span>{f(a.forgotSent, { email: sentTo })}</span>
        </p>
      ) : (
        <form onSubmit={onSubmit} className="flex flex-col gap-4">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="email">{a.email}</Label>
            <Input id="email" type="email" dir="ltr" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder={a.emailPlaceholder} />
          </div>
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <Button type="submit" loading={loading} disabled={!providers}>
            {a.sendLink}
          </Button>
        </form>
      )}
      <Link href="/login" className="text-center text-xs font-medium text-primary hover:underline">
        {a.backToSignIn}
      </Link>
    </AuthCard>
  );
}

"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { CheckCircle2 } from "lucide-react";
import { api, ApiError, setToken } from "@/lib/api-client";
import { useI18n } from "@/lib/i18n/provider";
import { AuthCard } from "@/components/auth-card";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";

type State = { kind: "loading" } | { kind: "form"; token: string } | { kind: "invalid" } | { kind: "done" };

/** Landing page of the emailed link: /reset-password#token=… (a fragment, so the token never reaches a server log). */
export default function ResetPasswordPage() {
  const { t, errorMessage } = useI18n();
  const a = t.auth;
  const [state, setState] = useState<State>({ kind: "loading" });
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const token = new URLSearchParams(window.location.hash.slice(1)).get("token");
    // Out of the address bar and history right away.
    window.history.replaceState(null, "", window.location.pathname);
    setState(token ? { kind: "form", token } : { kind: "invalid" });
  }, []);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (state.kind !== "form") return;
    if (password !== confirm) {
      setError(a.mismatch);
      return;
    }
    setError(null);
    setSaving(true);
    try {
      await api.post("/auth/reset-password", { token: state.token, password });
      // Every session was revoked, including one in this browser.
      setToken(null);
      setState({ kind: "done" });
    } catch (err) {
      const code = err instanceof ApiError ? (err.details as { code?: string } | undefined)?.code : undefined;
      if (code === "RESET_LINK_INVALID") setState({ kind: "invalid" });
      else setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <AuthCard title={a.resetTitle} description={state.kind === "form" ? a.resetDesc : undefined}>
      {state.kind === "loading" && <span className="mx-auto h-6 w-6 animate-spin rounded-full border-2 border-primary border-t-transparent" />}

      {state.kind === "invalid" && (
        <>
          <p role="alert" className="text-center text-sm text-muted-foreground">
            {a.resetInvalid}
          </p>
          <Link href="/forgot-password" className={buttonVariants()}>
            {a.requestNew}
          </Link>
        </>
      )}

      {state.kind === "done" && (
        <>
          <p role="status" className="flex items-start gap-2 rounded-lg bg-success/10 p-4 text-sm">
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-success" aria-hidden />
            {a.resetDone}
          </p>
          <Link href="/login" className={buttonVariants()}>
            {t.common.signIn}
          </Link>
        </>
      )}

      {state.kind === "form" && (
        <form onSubmit={onSubmit} className="flex flex-col gap-4">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="new-password">{a.newPassword}</Label>
            <Input id="new-password" type="password" autoComplete="new-password" required minLength={8} value={password} onChange={(e) => setPassword(e.target.value)} placeholder={a.passwordMin} />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="confirm-password">{a.confirmPassword}</Label>
            <Input id="confirm-password" type="password" autoComplete="new-password" required minLength={8} value={confirm} onChange={(e) => setConfirm(e.target.value)} />
          </div>
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <Button type="submit" loading={saving}>
            {a.savePassword}
          </Button>
        </form>
      )}
    </AuthCard>
  );
}

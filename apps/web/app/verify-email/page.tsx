"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { CheckCircle2 } from "lucide-react";
import { api } from "@/lib/api-client";
import { useAuth } from "@/lib/auth-context";
import { useI18n } from "@/lib/i18n/provider";
import { AuthCard } from "@/components/auth-card";
import { buttonVariants } from "@/components/ui/button";

type State = "checking" | "done" | "invalid";

/** Landing page of the confirmation email: /verify-email#token=… (a fragment, so the token never reaches a server log). */
export default function VerifyEmailPage() {
  const { t } = useI18n();
  const v = t.verifyEmail;
  const { user, refresh } = useAuth();
  const [state, setState] = useState<State>("checking");
  const started = useRef(false);

  useEffect(() => {
    // Strict mode runs effects twice; the link works only once.
    if (started.current) return;
    started.current = true;
    const token = new URLSearchParams(window.location.hash.slice(1)).get("token");
    window.history.replaceState(null, "", window.location.pathname);
    if (!token) {
      setState("invalid");
      return;
    }
    api
      .post("/auth/verify-email", { token })
      .then(async () => {
        setState("done");
        await refresh();
      })
      .catch(() => setState("invalid"));
  }, [refresh]);

  return (
    <AuthCard title={state === "done" ? v.doneTitle : state === "invalid" ? v.invalidTitle : v.checking}>
      {state === "checking" && <span className="mx-auto h-6 w-6 animate-spin rounded-full border-2 border-primary border-t-transparent" />}

      {state === "done" && (
        <>
          <p role="status" className="flex items-start gap-2 rounded-lg bg-success/10 p-4 text-sm">
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-success" aria-hidden />
            {v.doneBody}
          </p>
          <Link href={user ? "/dashboard" : "/login"} className={buttonVariants()}>
            {user ? v.goDashboard : t.common.signIn}
          </Link>
        </>
      )}

      {state === "invalid" && (
        <>
          <p role="alert" className="text-center text-sm text-muted-foreground">
            {v.invalidBody}
          </p>
          <Link href={user ? "/dashboard" : "/login"} className={buttonVariants()}>
            {user ? v.goDashboard : t.common.signIn}
          </Link>
        </>
      )}
    </AuthCard>
  );
}

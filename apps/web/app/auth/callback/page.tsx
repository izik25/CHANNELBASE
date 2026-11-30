"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/lib/auth-context";
import { trackSignUp } from "@/lib/analytics";

/** Landing page for Google sign-in: the API has already set the session cookie and redirects here. */
export default function AuthCallbackPage() {
  const { refresh } = useAuth();
  const router = useRouter();

  useEffect(() => {
    // The API adds #new=1 when this Google sign-in created the account.
    const isNewAccount = new URLSearchParams(window.location.hash.slice(1)).get("new") === "1";
    window.history.replaceState(null, "", window.location.pathname);
    refresh().then(() => {
      if (isNewAccount) trackSignUp("google");
      router.replace("/dashboard");
    });
  }, [refresh, router]);

  return (
    <div className="flex min-h-screen items-center justify-center bg-gradient-hero">
      <span className="h-6 w-6 animate-spin rounded-full border-2 border-primary border-t-transparent" />
    </div>
  );
}

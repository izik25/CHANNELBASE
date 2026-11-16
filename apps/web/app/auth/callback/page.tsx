"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/lib/auth-context";
import { setToken } from "@/lib/api-client";
import { trackSignUp } from "@/lib/analytics";

/** Landing page for Google sign-in: the API redirects here with the session token in the URL fragment. */
export default function AuthCallbackPage() {
  const { refresh } = useAuth();
  const router = useRouter();

  useEffect(() => {
    const fragment = new URLSearchParams(window.location.hash.slice(1));
    const token = fragment.get("token");
    // The API adds new=1 when this Google sign-in created the account.
    const isNewAccount = fragment.get("new") === "1";
    // Drop the token from the address bar / history right away.
    window.history.replaceState(null, "", window.location.pathname);
    if (!token) {
      router.replace("/login");
      return;
    }
    setToken(token);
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

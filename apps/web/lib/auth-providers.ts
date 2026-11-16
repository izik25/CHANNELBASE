"use client";

import { useEffect, useState } from "react";
import { api } from "@/lib/api-client";

export interface AuthProviders {
  google: boolean;
  /** Email sending is configured, so "Forgot password?" can work. */
  passwordReset: boolean;
}

let cached: Promise<AuthProviders> | null = null;

/** What the API can do for sign-in, fetched once per page load. null while loading. */
export function useAuthProviders(): AuthProviders | null {
  const [providers, setProviders] = useState<AuthProviders | null>(null);
  useEffect(() => {
    cached ??= api.get<AuthProviders>("/auth/providers").catch(() => {
      cached = null;
      return { google: false, passwordReset: false };
    });
    let alive = true;
    cached.then((p) => alive && setProviders(p));
    return () => {
      alive = false;
    };
  }, []);
  return providers;
}

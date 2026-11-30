"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { api } from "./api-client";
import { trackSignUp } from "./analytics";

/** This billing period's video allowance; null when the user has no plan. */
export interface VideoQuota {
  used: number;
  limit: number;
  remaining: number;
  planName: string;
  status: "ACTIVE" | "CANCELED";
  periodEnd: string;
}

export interface CurrentUser {
  id: string;
  email: string;
  name: string | null;
  role: "USER" | "ADMIN";
  /** False until the emailed link is opened; building and producing need it. */
  emailVerified: boolean;
  creditBalance: number;
  createdAt: string;
  videoQuota: VideoQuota | null;
}

interface AuthContextValue {
  user: CurrentUser | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<void>;
  register: (email: string, password: string, name?: string) => Promise<void>;
  logout: () => Promise<void>;
  refresh: () => Promise<void>;
}

const AuthContext = React.createContext<AuthContextValue | null>(null);

export function useAuth() {
  const ctx = React.useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = React.useState<CurrentUser | null>(null);
  const [loading, setLoading] = React.useState(true);

  const refresh = React.useCallback(async () => {
    try {
      const me = await api.get<CurrentUser>("/auth/me");
      setUser(me);
    } catch {
      setUser(null);
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    refresh();
  }, [refresh]);

  const login = React.useCallback(
    async (email: string, password: string) => {
      // The API sets the session cookie.
      await api.post("/auth/login", { email, password });
      await refresh();
    },
    [refresh],
  );

  const register = React.useCallback(
    async (email: string, password: string, name?: string) => {
      // The confirmation email goes out in the language the page is shown in.
      const locale = document.documentElement.lang || undefined;
      await api.post("/auth/register", { email, password, name, locale });
      await refresh();
      // Only fires if the visitor allowed analytics/advertising cookies (lib/analytics.ts).
      trackSignUp("email");
    },
    [refresh],
  );

  const logout = React.useCallback(async () => {
    await api.post("/auth/logout").catch(() => undefined);
    setUser(null);
  }, []);

  return <AuthContext.Provider value={{ user, loading, login, register, logout, refresh }}>{children}</AuthContext.Provider>;
}

export function useRequireAuth() {
  const { user, loading } = useAuth();
  const router = useRouter();
  React.useEffect(() => {
    if (!loading && !user) router.replace("/login");
  }, [loading, user, router]);
  return { user, loading };
}

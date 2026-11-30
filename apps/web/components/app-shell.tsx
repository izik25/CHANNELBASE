"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { Sparkles, LogOut, ShieldCheck, Film, UserCircle } from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import { useI18n } from "@/lib/i18n/provider";
import { Button } from "@/components/ui/button";
import { LanguageSwitcher } from "@/components/language-switcher";
import { VerifyEmailBanner } from "@/components/verify-email-banner";

export function AppShell({ children }: { children: React.ReactNode }) {
  const { user, logout } = useAuth();
  const { t, f } = useI18n();
  const router = useRouter();
  const quota = user?.videoQuota;

  return (
    <div className="min-h-screen bg-background">
      <header className="sticky top-0 z-40 border-b border-border bg-background/80 backdrop-blur">
        <div className="container flex h-16 items-center justify-between">
          <Link href="/dashboard" className="flex items-center gap-2 font-semibold">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary text-primary-foreground">
              <Sparkles className="h-4 w-4" />
            </span>
            ChannelBase
          </Link>
          <div className="flex items-center gap-3">
            {user && (
              <Link
                href="/profile"
                title={quota ? f(t.shell.quotaTitle, { plan: quota.planName, used: quota.used, limit: quota.limit }) : t.shell.choosePlan}
                className="hidden items-center gap-1.5 rounded-full border border-border bg-secondary px-3 py-1 text-xs font-medium text-secondary-foreground hover:bg-secondary/70 sm:flex"
              >
                <Film className="h-3.5 w-3.5 text-accent" />
                {quota ? f(t.shell.videosLeft, { remaining: quota.remaining, limit: quota.limit }) : t.shell.noPlan}
              </Link>
            )}
            {user?.role === "ADMIN" && (
              <Button variant="ghost" size="sm" onClick={() => router.push("/admin")}>
                <ShieldCheck className="h-4 w-4" />
                {t.shell.admin}
              </Button>
            )}
            <LanguageSwitcher />
            {user && (
              <Link href="/profile" className="flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground" title={t.shell.myProfile}>
                <UserCircle className="h-5 w-5" />
                <span className="hidden sm:inline">{user.email}</span>
              </Link>
            )}
            <Button
              variant="ghost"
              size="icon"
              aria-label={t.common.signOut}
              title={t.common.signOut}
              onClick={async () => {
                await logout();
                router.push("/");
              }}
            >
              <LogOut className="h-4 w-4 rtl:-scale-x-100" />
            </Button>
          </div>
        </div>
      </header>
      <main className="container py-8">
        <VerifyEmailBanner />
        {children}
      </main>
    </div>
  );
}

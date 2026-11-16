"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { Sparkles, LogOut, ShieldCheck, Film, UserCircle } from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import { Button } from "@/components/ui/button";

export function AppShell({ children }: { children: React.ReactNode }) {
  const { user, logout } = useAuth();
  const router = useRouter();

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
                title={user.videoQuota ? `${user.videoQuota.planName} plan · ${user.videoQuota.used} of ${user.videoQuota.limit} videos used` : "Choose a plan"}
                className="hidden items-center gap-1.5 rounded-full border border-border bg-secondary px-3 py-1 text-xs font-medium text-secondary-foreground hover:bg-secondary/70 sm:flex"
              >
                <Film className="h-3.5 w-3.5 text-accent" />
                {user.videoQuota ? `${user.videoQuota.remaining} / ${user.videoQuota.limit} videos left` : "No plan"}
              </Link>
            )}
            {user?.role === "ADMIN" && (
              <Button variant="ghost" size="sm" onClick={() => router.push("/admin")}>
                <ShieldCheck className="h-4 w-4" />
                Admin
              </Button>
            )}
            {user && (
              <Link href="/profile" className="flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground" title="My profile">
                <UserCircle className="h-5 w-5" />
                <span className="hidden sm:inline">{user.email}</span>
              </Link>
            )}
            <Button
              variant="ghost"
              size="icon"
              onClick={async () => {
                await logout();
                router.push("/");
              }}
            >
              <LogOut className="h-4 w-4" />
            </Button>
          </div>
        </div>
      </header>
      <main className="container py-8">{children}</main>
    </div>
  );
}

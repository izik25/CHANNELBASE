"use client";

import Link from "next/link";
import { usePathname, useParams } from "next/navigation";
import { useRequireAuth } from "@/lib/auth-context";
import { useApiData } from "@/lib/hooks";
import { AppShell } from "@/components/app-shell";
import { Skeleton } from "@/components/ui/skeleton";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { useI18n } from "@/lib/i18n/provider";
import type { Dictionary } from "@/lib/i18n/dictionaries/en";

interface ChannelDetail {
  channel: { id: string; name: string; tagline: string | null; status: string; avatarUrl: string | null };
}

const TABS: { href: string; key: keyof Dictionary["channel"]["tabs"] }[] = [
  { href: "", key: "overview" },
  { href: "/content", key: "content" },
  { href: "/calendar", key: "calendar" },
  { href: "/characters", key: "characters" },
  { href: "/brand", key: "brand" },
  { href: "/assets", key: "assets" },
  { href: "/youtube", key: "youtube" },
  { href: "/analytics", key: "analytics" },
  { href: "/settings", key: "settings" },
];

export default function ChannelLayout({ children }: { children: React.ReactNode }) {
  const { user, loading: authLoading } = useRequireAuth();
  const { t, label } = useI18n();
  const params = useParams<{ id: string }>();
  const pathname = usePathname();
  const { data, loading } = useApiData<ChannelDetail>(user ? `/channels/${params.id}` : null);

  const base = `/channels/${params.id}`;
  const activeTab = TABS.slice().reverse().find((t) => pathname === `${base}${t.href}` || (t.href !== "" && pathname.startsWith(`${base}${t.href}`)))?.href ?? "";

  if (authLoading || !user) return null;

  return (
    <AppShell>
      <div className="mb-6 flex items-center gap-4">
        {data?.channel.avatarUrl && <img src={data.channel.avatarUrl} alt="" className="h-14 w-14 shrink-0 rounded-full border border-border object-cover" />}
        <div className="min-w-0">
          {loading || !data ? (
            <Skeleton className="h-9 w-64" />
          ) : (
            <div className="flex flex-wrap items-center gap-3">
              <h1 className="text-2xl font-bold tracking-tight">{data.channel.name}</h1>
              <Badge variant={data.channel.status === "ACTIVE" ? "success" : "secondary"}>{label("status", data.channel.status)}</Badge>
            </div>
          )}
          {data?.channel.tagline && <p className="mt-1 text-sm text-muted-foreground">{data.channel.tagline}</p>}
        </div>
      </div>

      <nav className="mb-6 flex gap-1 overflow-x-auto border-b border-border pb-px">
        {TABS.map((tab) => (
          <Link
            key={tab.href}
            href={`${base}${tab.href}`}
            className={cn(
              "whitespace-nowrap border-b-2 px-3 py-2 text-sm font-medium transition-colors",
              activeTab === tab.href ? "border-primary text-foreground" : "border-transparent text-muted-foreground hover:text-foreground",
            )}
          >
            {t.channel.tabs[tab.key]}
          </Link>
        ))}
      </nav>

      {children}
    </AppShell>
  );
}

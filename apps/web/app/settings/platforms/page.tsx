"use client";

import Link from "next/link";
import { useRequireAuth } from "@/lib/auth-context";
import { useApiData } from "@/lib/hooks";
import { AppShell } from "@/components/app-shell";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { ArrowRight, Youtube } from "lucide-react";

interface PlatformAccount {
  id: string;
  platform: string;
  status: "pending" | "connected";
  mock: boolean;
  channelName: string | null;
  channel: { id: string; name: string } | null;
}

/** Overview only: each channel connects to YouTube from its own YouTube tab. */
export default function PlatformsPage() {
  const { user, loading } = useRequireAuth();
  const { data, loading: dataLoading } = useApiData<{ accounts: PlatformAccount[] }>(user ? "/platform-accounts" : null);

  if (loading || !user || dataLoading || !data) {
    return (
      <AppShell>
        <Skeleton className="h-64" />
      </AppShell>
    );
  }

  const youtube = data.accounts.filter((a) => a.platform === "YOUTUBE");

  return (
    <AppShell>
      <h1 className="mb-6 text-2xl font-bold tracking-tight">Connected platforms</h1>
      <Card className="max-w-lg">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Youtube className="h-5 w-5 text-destructive" /> YouTube
          </CardTitle>
          <CardDescription>Each channel connects to its own YouTube channel from the channel&apos;s YouTube tab.</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          {youtube.length === 0 ? (
            <p className="text-sm text-muted-foreground">No channel is connected yet.</p>
          ) : (
            youtube.map((a) => (
              <Link
                key={a.id}
                href={a.channel ? `/channels/${a.channel.id}/youtube` : "/dashboard"}
                className="flex items-center justify-between gap-3 rounded-lg border border-border p-3 transition-colors hover:bg-secondary/40"
              >
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium">{a.channel?.name ?? "Unassigned"}</p>
                  <p className="truncate text-xs text-muted-foreground">{a.channelName ?? "Waiting for a YouTube channel"}</p>
                </div>
                <div className="flex items-center gap-2">
                  <Badge variant={a.status === "connected" ? "success" : "warning"}>{a.mock ? "Simulated" : a.status === "connected" ? "Connected" : "Pending"}</Badge>
                  <ArrowRight className="h-4 w-4 text-muted-foreground" />
                </div>
              </Link>
            ))
          )}
        </CardContent>
      </Card>
    </AppShell>
  );
}

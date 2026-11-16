"use client";

import { useRequireAuth } from "@/lib/auth-context";
import { AppShell } from "@/components/app-shell";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { SubscriptionPanel } from "@/components/subscription-panel";

export default function ProfilePage() {
  const { user, loading } = useRequireAuth();

  if (loading || !user) {
    return (
      <AppShell>
        <Skeleton className="h-96" />
      </AppShell>
    );
  }

  return (
    <AppShell>
      <h1 className="mb-6 text-2xl font-bold tracking-tight">My profile</h1>

      <Card className="mb-6 max-w-xl">
        <CardHeader>
          <CardTitle>Account</CardTitle>
        </CardHeader>
        <CardContent className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 text-sm">
          {user.name && (
            <>
              <span className="text-muted-foreground">Name</span>
              <span>{user.name}</span>
            </>
          )}
          <span className="text-muted-foreground">Email</span>
          <span className="break-all">{user.email}</span>
          {user.createdAt && (
            <>
              <span className="text-muted-foreground">Member since</span>
              <span>{new Date(user.createdAt).toLocaleDateString(undefined, { year: "numeric", month: "long" })}</span>
            </>
          )}
        </CardContent>
      </Card>

      <h2 className="mb-4 text-lg font-semibold">Plan &amp; usage</h2>
      <SubscriptionPanel />
    </AppShell>
  );
}

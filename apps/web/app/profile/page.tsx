"use client";

import { useRequireAuth } from "@/lib/auth-context";
import { AppShell } from "@/components/app-shell";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { SubscriptionPanel } from "@/components/subscription-panel";
import { useI18n } from "@/lib/i18n/provider";

export default function ProfilePage() {
  const { user, loading } = useRequireAuth();
  const { t, formatDate } = useI18n();

  if (loading || !user) {
    return (
      <AppShell>
        <Skeleton className="h-96" />
      </AppShell>
    );
  }

  return (
    <AppShell>
      <h1 className="mb-6 text-2xl font-bold tracking-tight">{t.profile.title}</h1>

      <Card className="mb-6 max-w-xl">
        <CardHeader>
          <CardTitle>{t.profile.account}</CardTitle>
        </CardHeader>
        <CardContent className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 text-sm">
          {user.name && (
            <>
              <span className="text-muted-foreground">{t.profile.name}</span>
              <span>{user.name}</span>
            </>
          )}
          <span className="text-muted-foreground">{t.profile.email}</span>
          <span className="break-all">{user.email}</span>
          {user.createdAt && (
            <>
              <span className="text-muted-foreground">{t.profile.memberSince}</span>
              <span>{formatDate(user.createdAt, { year: "numeric", month: "long" })}</span>
            </>
          )}
        </CardContent>
      </Card>

      <h2 className="mb-4 text-lg font-semibold">{t.profile.planUsage}</h2>
      <SubscriptionPanel />
    </AppShell>
  );
}

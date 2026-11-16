"use client";

import { useRequireAuth } from "@/lib/auth-context";
import { AppShell } from "@/components/app-shell";
import { Skeleton } from "@/components/ui/skeleton";
import { SubscriptionPanel } from "@/components/subscription-panel";

export default function BillingPage() {
  const { user, loading } = useRequireAuth();

  return (
    <AppShell>
      <h1 className="mb-6 text-2xl font-bold tracking-tight">Billing</h1>
      {loading || !user ? <Skeleton className="h-96" /> : <SubscriptionPanel />}
    </AppShell>
  );
}

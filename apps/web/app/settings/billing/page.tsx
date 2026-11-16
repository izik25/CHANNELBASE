"use client";

import { useRequireAuth } from "@/lib/auth-context";
import { AppShell } from "@/components/app-shell";
import { Skeleton } from "@/components/ui/skeleton";
import { SubscriptionPanel } from "@/components/subscription-panel";
import { useI18n } from "@/lib/i18n/provider";

export default function BillingPage() {
  const { user, loading } = useRequireAuth();
  const { t } = useI18n();

  return (
    <AppShell>
      <h1 className="mb-6 text-2xl font-bold tracking-tight">{t.billing.title}</h1>
      {loading || !user ? <Skeleton className="h-96" /> : <SubscriptionPanel />}
    </AppShell>
  );
}

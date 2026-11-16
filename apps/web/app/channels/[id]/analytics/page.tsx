"use client";

import { BarChart3 } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { useI18n } from "@/lib/i18n/provider";

export default function AnalyticsPage() {
  const { t } = useI18n();
  return (
    <Card>
      <CardContent className="flex flex-col items-center gap-3 py-16 text-center">
        <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-secondary">
          <BarChart3 className="h-6 w-6 text-muted-foreground" />
        </div>
        <p className="font-medium">{t.analytics.title}</p>
        <p className="max-w-sm text-sm text-muted-foreground">{t.analytics.desc}</p>
      </CardContent>
    </Card>
  );
}

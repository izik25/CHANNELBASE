"use client";

import { useEffect, useState } from "react";
import { useI18n } from "@/lib/i18n/provider";
import { cn } from "@/lib/utils";

/** m:ss, or h:mm:ss past an hour. */
function clock(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = String(total % 60).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${m}:${s}`;
}

/**
 * A clock that ticks every second under a progress bar: how long it has been running and roughly
 * how long is left, so a long stage (video generation can take minutes) never looks frozen.
 * Past the estimate it says it's taking longer than usual instead of counting below zero.
 */
export function ProductionTimer({ startedAt, estimatedEndAt, className }: { startedAt?: string | null; estimatedEndAt?: string | null; className?: string }) {
  const { t, f } = useI18n();
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  if (!startedAt) return null;
  const elapsed = now - new Date(startedAt).getTime();
  const left = estimatedEndAt ? new Date(estimatedEndAt).getTime() - now : null;
  const remaining =
    left === null ? null : left <= 0 ? t.timer.longer : left < 60_000 ? t.timer.underMinute : f(t.timer.minutesLeft, { n: Math.ceil(left / 60_000) });

  return (
    <p className={cn("flex flex-wrap items-center justify-center gap-x-2 gap-y-1 text-xs text-muted-foreground", className)} aria-live="off">
      <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-primary" aria-hidden />
      <span>
        {t.timer.elapsed}{" "}
        <span dir="ltr" className="font-medium tabular-nums text-foreground">
          {clock(elapsed)}
        </span>
      </span>
      {remaining && (
        <>
          <span aria-hidden>·</span>
          <span>{remaining}</span>
        </>
      )}
    </p>
  );
}

"use client";

import { useMemo, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useApiData } from "@/lib/hooks";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { useI18n } from "@/lib/i18n/provider";

interface PlanItem {
  id: string;
  titleIdea: string;
  format: string;
  targetPublishDate: string;
  episode: { id: string; status: string } | null;
}

interface Plan {
  id: string;
  items: PlanItem[];
}

/** Russian and French calendars start on Monday; the others on Sunday. */
const MONDAY_FIRST = new Set(["ru", "fr"]);

export default function CalendarPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const { t, f, p, locale } = useI18n();
  const weekStart = MONDAY_FIRST.has(locale) ? 1 : 0;
  // 2023-01-01 was a Sunday, so day `i` of that week is weekday `i`.
  const weekdays = useMemo(() => {
    const fmt = new Intl.DateTimeFormat(locale, { weekday: "short" });
    return Array.from({ length: 7 }, (_, i) => fmt.format(new Date(2023, 0, 1 + ((i + weekStart) % 7))));
  }, [locale, weekStart]);
  const [cursor, setCursor] = useState(() => new Date());
  const { data, loading } = useApiData<{ plans: Plan[] }>(`/channels/${params.id}/calendar`);

  const items = useMemo(() => (data?.plans ?? []).flatMap((p) => p.items), [data]);

  const monthStart = new Date(cursor.getFullYear(), cursor.getMonth(), 1);
  const monthEnd = new Date(cursor.getFullYear(), cursor.getMonth() + 1, 0);
  const gridStart = new Date(monthStart);
  gridStart.setDate(gridStart.getDate() - ((gridStart.getDay() - weekStart + 7) % 7));
  const days: Date[] = [];
  for (let d = new Date(gridStart); days.length < 42; d.setDate(d.getDate() + 1)) {
    days.push(new Date(d));
  }

  const itemsByDay = useMemo(() => {
    const map = new Map<string, PlanItem[]>();
    for (const item of items) {
      const key = new Date(item.targetPublishDate).toDateString();
      map.set(key, [...(map.get(key) ?? []), item]);
    }
    return map;
  }, [items]);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-semibold">{cursor.toLocaleDateString(locale, { month: "long", year: "numeric" })}</h2>
        <div className="flex gap-1">
          <Button variant="outline" size="icon" onClick={() => setCursor(new Date(cursor.getFullYear(), cursor.getMonth() - 1, 1))}>
            <ChevronLeft className="h-4 w-4 rtl:rotate-180" />
          </Button>
          <Button variant="outline" onClick={() => setCursor(new Date())}>
            {t.calendar.today}
          </Button>
          <Button variant="outline" size="icon" onClick={() => setCursor(new Date(cursor.getFullYear(), cursor.getMonth() + 1, 1))}>
            <ChevronRight className="h-4 w-4 rtl:rotate-180" />
          </Button>
        </div>
      </div>

      {loading ? (
        <Skeleton className="h-96" />
      ) : (
        <Card>
          <CardContent className="p-2 sm:p-4">
            <div className="grid grid-cols-7 gap-px overflow-hidden rounded-lg border border-border bg-border text-xs">
              {weekdays.map((w) => (
                <div key={w} className="bg-secondary p-2 text-center font-medium text-muted-foreground">
                  {w}
                </div>
              ))}
              {days.map((day) => {
                const inMonth = day.getMonth() === cursor.getMonth();
                const dayItems = itemsByDay.get(day.toDateString()) ?? [];
                return (
                  <div key={day.toISOString()} className={cn("min-h-24 bg-background p-1.5", !inMonth && "opacity-40")}>
                    <p className="mb-1 text-[11px] text-muted-foreground">{day.getDate()}</p>
                    <div className="flex flex-col gap-1">
                      {dayItems.slice(0, 3).map((item) => (
                        <button
                          key={item.id}
                          onClick={() => item.episode && router.push(`/episodes/${item.episode.id}`)}
                          className="w-full truncate rounded bg-primary/10 px-1.5 py-0.5 text-start text-[10px] font-medium text-primary hover:bg-primary/20"
                          title={item.titleIdea}
                        >
                          {item.titleIdea}
                        </button>
                      ))}
                      {dayItems.length > 3 && <span className="text-[10px] text-muted-foreground">{f(t.calendar.more, { n: dayItems.length - 3 })}</span>}
                    </div>
                  </div>
                );
              })}
            </div>
          </CardContent>
        </Card>
      )}

      <div className="flex flex-wrap gap-2 text-xs text-muted-foreground">
        <Badge variant="secondary">{p(t.calendar.longPlanned, items.filter((i) => i.format === "LONG_VIDEO").length)}</Badge>
        <Badge variant="secondary">{p(t.calendar.shortsPlanned, items.filter((i) => i.format === "SHORT").length)}</Badge>
      </div>
    </div>
  );
}

"use client";

import { useI18n } from "@/lib/i18n/provider";
import { formatUsd, salePrice, type PublicPromotion } from "@/lib/promotion";
import { cn } from "@/lib/utils";

/** "$35/mo", or during a sale "<s>$35</s> $31.50/mo". */
export function PlanPrice({ priceUsd, promotion, className }: { priceUsd: string | number; promotion?: PublicPromotion | null; className?: string }) {
  const { t, f } = useI18n();
  const regular = Number(priceUsd);
  const now = salePrice(regular, promotion);
  return (
    <p className={cn("flex flex-wrap items-baseline gap-x-2 font-bold", className)}>
      {now < regular && (
        <s className="text-[0.55em] font-medium text-muted-foreground" aria-label={f(t.promo.regular, { price: formatUsd(regular) })}>
          {formatUsd(regular)}
        </s>
      )}
      <span>
        {formatUsd(now)}
        <span className="text-sm font-normal text-muted-foreground">{t.common.perMonth}</span>
      </span>
    </p>
  );
}

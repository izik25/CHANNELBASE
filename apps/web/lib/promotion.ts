import { discountedPrice, type Promotion } from "@channelbase/shared";

/** The running sale as the API's /billing endpoints (and the homepage) describe it. */
export type PublicPromotion = Pick<Promotion, "id" | "percentOff" | "endsAt">;

export function toPublicPromotion(promotion: Promotion | null): PublicPromotion | null {
  return promotion ? { id: promotion.id, percentOff: promotion.percentOff, endsAt: promotion.endsAt } : null;
}

/** "$35" or "$31.50". */
export function formatUsd(value: number | string): string {
  const n = Number(value);
  return `$${Number.isInteger(n) ? n.toFixed(0) : n.toFixed(2)}`;
}

/** What a plan costs right now. Display only: the API sets the checkout amount itself. */
export function salePrice(priceUsd: number | string, promotion: PublicPromotion | null | undefined): number {
  return discountedPrice(Number(priceUsd), (promotion as Promotion | null | undefined) ?? null);
}

/** The sale's last day, as a date in Israel time (the offer ends at midnight there). */
export function promotionLastDay(promotion: PublicPromotion, locale: string): string {
  return new Date(Date.parse(promotion.endsAt) - 1).toLocaleDateString(locale, { month: "long", day: "numeric", timeZone: "Asia/Jerusalem" });
}

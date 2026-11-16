/**
 * Time-boxed price promotions. The API applies the active one at checkout (and accepts its price
 * when the payment callback arrives); the web app only displays it. Times are absolute instants.
 *
 * A promotional price is locked in: PayPlus charges the checkout amount on every monthly renewal,
 * so a subscription bought during the sale keeps the discount for as long as it stays active.
 */
export interface Promotion {
  id: string;
  /** Whole percent off every paid plan. */
  percentOff: number;
  startsAt: string;
  /** Exclusive end. */
  endsAt: string;
}

/** Black Friday 2026, approved by the owner on 2026-11-16: 10% off, through Cyber Monday (Israel time). */
export const PROMOTIONS: readonly Promotion[] = [
  { id: "black_friday_2026", percentOff: 10, startsAt: "2026-11-16T00:00:00+02:00", endsAt: "2026-12-01T00:00:00+02:00" },
];

/** A payment callback can trail its checkout; a checkout opened just before the end still gets the price. */
export const PROMOTION_PAYMENT_GRACE_MS = 24 * 60 * 60 * 1000;

export function activePromotion(now: Date = new Date(), graceMs = 0): Promotion | null {
  const t = now.getTime();
  return PROMOTIONS.find((p) => t >= Date.parse(p.startsAt) && t < Date.parse(p.endsAt) + graceMs) ?? null;
}

/** The price after the promotion, rounded to cents. */
export function discountedPrice(priceUsd: number, promotion: Promotion | null): number {
  if (!promotion) return priceUsd;
  return Math.round(priceUsd * (100 - promotion.percentOff)) / 100;
}

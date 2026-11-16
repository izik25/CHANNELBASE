import { describe, expect, it } from "vitest";
import { activePromotion, discountedPrice, PROMOTION_PAYMENT_GRACE_MS } from "@channelbase/shared";

describe("Black Friday 2026 promotion", () => {
  const at = (iso: string) => new Date(iso);

  it("runs from Nov 16 through the end of Nov 30, Israel time", () => {
    expect(activePromotion(at("2026-11-15T21:59:59Z"))).toBeNull(); // 23:59:59 IST, Nov 15
    expect(activePromotion(at("2026-11-15T22:00:00Z"))?.id).toBe("black_friday_2026"); // 00:00 IST, Nov 16
    expect(activePromotion(at("2026-11-30T21:59:59Z"))?.id).toBe("black_friday_2026"); // 23:59:59 IST, Nov 30
    expect(activePromotion(at("2026-11-30T22:00:00Z"))).toBeNull(); // 00:00 IST, Dec 1
  });

  it("still accepts the sale price for a late payment callback within the grace period", () => {
    expect(activePromotion(at("2026-12-01T12:00:00Z"), PROMOTION_PAYMENT_GRACE_MS)?.id).toBe("black_friday_2026");
    expect(activePromotion(at("2026-12-02T12:00:00Z"), PROMOTION_PAYMENT_GRACE_MS)).toBeNull();
  });

  it("takes 10% off every plan, to the cent", () => {
    const promo = activePromotion(at("2026-11-27T12:00:00Z"));
    expect([35, 62, 88].map((p) => discountedPrice(p, promo))).toEqual([31.5, 55.8, 79.2]);
    expect(discountedPrice(35, null)).toBe(35);
  });
});

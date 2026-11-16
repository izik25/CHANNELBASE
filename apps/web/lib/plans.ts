import type { Plan } from "@/components/plans-dialog";
import { runtimeEnv } from "@/lib/site";

/**
 * The confirmed live plans (GET /api/billing/plans, 16 Nov 2026). Only shown if the API can't be
 * reached while rendering; never edit these to change a price — prices live in the database.
 */
export const FALLBACK_PLANS: Plan[] = [
  { id: "plan_starter", name: "Starter", priceUsd: "35.00", videosPerMonth: 4, features: [] },
  { id: "plan_growth", name: "Growth", priceUsd: "62.00", videosPerMonth: 8, features: [] },
  { id: "plan_pro", name: "Pro", priceUsd: "88.00", videosPerMonth: 12, features: [] },
];

/** Plans for server-rendered marketing pages, so prices are in the first HTML. Cached for 5 minutes. */
export async function getPublicPlans(): Promise<Plan[]> {
  // Inside the container the API is reachable directly; the public URL works too (via Caddy).
  const base = runtimeEnv("API_INTERNAL_URL") ?? runtimeEnv("NEXT_PUBLIC_API_URL") ?? process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000";
  try {
    const response = await fetch(`${base}/billing/plans`, { next: { revalidate: 300 }, signal: AbortSignal.timeout(2500) });
    if (!response.ok) return FALLBACK_PLANS;
    const { plans } = (await response.json()) as { plans?: Plan[] };
    return Array.isArray(plans) && plans.length > 0 ? plans : FALLBACK_PLANS;
  } catch {
    return FALLBACK_PLANS;
  }
}

export function lowestPrice(plans: Plan[]): number {
  return Math.min(...plans.map((plan) => Number(plan.priceUsd)));
}

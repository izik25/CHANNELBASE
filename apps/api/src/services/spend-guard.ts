import { enforceSpendGuard } from "@channelbase/ai";
import { HttpError } from "../plugins/error-handler.js";

/**
 * Refuses new paid work (a video, a channel build, a logo draft) while the admin's monthly spend
 * cap is reached. The customer only hears that production is paused for a while; the numbers
 * and the reason are for the admin panel. Admins' own clicks aren't blocked, so the owner can
 * still test while it's tripped (autopilot is, for everyone).
 */
export async function assertSpendAllowed(user: { id: string; role: "USER" | "ADMIN" }): Promise<void> {
  if (user.role === "ADMIN") return;
  const verdict = await enforceSpendGuard(user.id);
  if (verdict.blocked) {
    throw new HttpError(503, "Video production is paused for a short while. Please try again later.", "PRODUCTION_PAUSED");
  }
}

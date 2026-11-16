/**
 * What a visitor was doing on the landing page when the sign-up dialog interrupted them.
 * Kept in sessionStorage so it survives the Google OAuth round trip; the dashboard picks it up
 * after sign-in to show the plans and resume the channel wizard.
 */
export interface PendingIntent {
  /** The channel idea typed into the landing page wizard. */
  prompt?: string;
  /** A plan picked from the landing page pricing section. */
  planId?: string;
}

const KEY = "channelbase:pending-intent";

export function savePendingIntent(intent: PendingIntent) {
  try {
    sessionStorage.setItem(KEY, JSON.stringify(intent));
  } catch {
    // Storage blocked: the visitor just lands on the dashboard without the resume.
  }
}

export function clearPendingIntent() {
  try {
    sessionStorage.removeItem(KEY);
  } catch {
    // ignore
  }
}

export function takePendingIntent(): PendingIntent | null {
  try {
    const raw = sessionStorage.getItem(KEY);
    sessionStorage.removeItem(KEY);
    return raw ? (JSON.parse(raw) as PendingIntent) : null;
  } catch {
    return null;
  }
}

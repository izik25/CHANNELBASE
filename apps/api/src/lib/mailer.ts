import { env } from "@channelbase/config";

/** True when transactional email can go out (Resend API key set). */
export function emailConfigured(): boolean {
  return Boolean(env.RESEND_API_KEY);
}

/** Sends one email through Resend's HTTP API. Throws on failure; callers decide whether that matters. */
export async function sendEmail(message: { to: string; subject: string; html: string; text: string }): Promise<void> {
  if (!env.RESEND_API_KEY) throw new Error("Email is not configured (RESEND_API_KEY is empty).");
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from: env.EMAIL_FROM, to: [message.to], subject: message.subject, html: message.html, text: message.text }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw new Error(`Resend answered ${response.status}: ${detail.slice(0, 300)}`);
  }
}

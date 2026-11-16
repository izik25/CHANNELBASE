import crypto from "node:crypto";
import { env } from "@channelbase/config";
import { createLogger } from "@channelbase/logger";

const log = createLogger("api:meta-capi");

/** The only events the website reports to Meta (see docs/analytics.md). */
export const META_EVENTS = ["PageView", "Lead", "CompleteRegistration", "InitiateCheckout", "Purchase"] as const;
export type MetaEventName = (typeof META_EVENTS)[number];

export interface MetaServerEvent {
  eventName: MetaEventName;
  /** Same id the browser Pixel used, so Meta counts the pair once. */
  eventId: string;
  eventSourceUrl: string;
  ipAddress?: string;
  userAgent?: string;
  /** Raw values; hashed here, never sent or logged in plain text. */
  email?: string | null;
  externalId?: string | null;
  /** The browser's _fbp / _fbc cookies, sent as-is (Meta's spec: not hashed). */
  fbp?: string;
  fbc?: string;
  customData?: Record<string, unknown>;
}

export function metaCapiConfigured(): boolean {
  return Boolean(env.NEXT_PUBLIC_META_PIXEL_ID && env.META_CAPI_ACCESS_TOKEN);
}

/** SHA-256 of the trimmed, lowercased value, as Meta's customer-information parameters require. */
function hash(value: string): string {
  return crypto.createHash("sha256").update(value.trim().toLowerCase()).digest("hex");
}

/**
 * Sends one event to the Conversions API. Callers only reach this for visitors who allowed
 * advertising cookies (the browser decides and only then calls us). Fire-and-forget: a Meta
 * outage must never break a sign-up or checkout, so errors are logged and swallowed.
 */
export async function sendMetaEvent(event: MetaServerEvent): Promise<void> {
  if (!metaCapiConfigured()) return;

  const userData: Record<string, unknown> = {};
  if (event.ipAddress) userData.client_ip_address = event.ipAddress;
  if (event.userAgent) userData.client_user_agent = event.userAgent;
  if (event.email) userData.em = [hash(event.email)];
  if (event.externalId) userData.external_id = [hash(event.externalId)];
  if (event.fbp) userData.fbp = event.fbp;
  if (event.fbc) userData.fbc = event.fbc;

  const body: Record<string, unknown> = {
    data: [
      {
        event_name: event.eventName,
        event_time: Math.floor(Date.now() / 1000),
        event_id: event.eventId,
        event_source_url: event.eventSourceUrl,
        action_source: "website",
        user_data: userData,
        ...(event.customData ? { custom_data: event.customData } : {}),
      },
    ],
    // In the body, not the query string, so the token never shows up in a logged URL.
    access_token: env.META_CAPI_ACCESS_TOKEN,
  };
  if (env.META_CAPI_TEST_EVENT_CODE) body.test_event_code = env.META_CAPI_TEST_EVENT_CODE;

  try {
    const response = await fetch(`https://graph.facebook.com/${env.META_GRAPH_API_VERSION}/${env.NEXT_PUBLIC_META_PIXEL_ID}/events`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) {
      const detail = (await response.json().catch(() => undefined)) as { error?: { message?: string; code?: number } } | undefined;
      log.warn({ status: response.status, eventName: event.eventName, metaError: detail?.error?.message, metaCode: detail?.error?.code }, "Meta Conversions API rejected an event");
    }
  } catch (err) {
    log.warn({ err: (err as Error).message, eventName: event.eventName }, "Meta Conversions API request failed");
  }
}

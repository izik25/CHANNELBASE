/**
 * Google Analytics 4 and the Meta Pixel (+ its server half, the Conversions API), loaded only
 * after the visitor allows the matching cookie category. Nothing in this file runs a tracker
 * on its own: ConsentProvider calls configureTracking() with the visitor's choice and the IDs.
 * See docs/analytics.md.
 */
import { api } from "@/lib/api-client";
import type { ConsentChoice } from "@/lib/consent";

export interface TrackingIds {
  ga4Id?: string;
  metaPixelId?: string;
}

interface TrackingConfig extends TrackingIds {
  consent: ConsentChoice;
}

/** A plan as the pricing UI knows it; value and currency always come from the real plan. */
export interface TrackedPlan {
  id: string;
  name: string;
  priceUsd: string | number;
}

type Gtag = (...args: unknown[]) => void;
type Fbq = ((...args: unknown[]) => void) & { callMethod?: (...args: unknown[]) => void; queue?: unknown[]; loaded?: boolean; version?: string; push?: unknown };

declare global {
  interface Window {
    dataLayer?: unknown[];
    gtag?: Gtag;
    fbq?: Fbq;
    _fbq?: Fbq;
  }
}

/** Public marketing pages, where Meta PageView is measured. The signed-in app is not. */
const AD_PAGEVIEW_PATHS = new Set(["/", "/faq", "/terms", "/privacy", "/login", "/register"]);

let config: TrackingConfig | null = null;
/** Events raised before the provider configured us (e.g. the OAuth callback page mounts first). */
const pending: Array<() => void> = [];
let gaLoaded = false;
let metaLoaded = false;

export function configureTracking(next: TrackingConfig) {
  const previous = config;
  config = next;

  if (previous?.consent.analytics && !next.consent.analytics) revokeAnalytics();
  if (previous?.consent.advertising && !next.consent.advertising) revokeAdvertising();
  if (next.consent.analytics && next.ga4Id) loadGa4(next.ga4Id);
  if (next.consent.advertising && next.metaPixelId) loadMetaPixel(next.metaPixelId);

  pending.splice(0).forEach((run) => run());
}

function whenConfigured(run: () => void) {
  if (config) run();
  else if (pending.length < 20) pending.push(run);
}

const analyticsOn = () => Boolean(config?.consent.analytics && config.ga4Id && window.gtag);
const advertisingOn = () => Boolean(config?.consent.advertising && config.metaPixelId && window.fbq);

function newEventId(): string {
  try {
    return crypto.randomUUID();
  } catch {
    return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
  }
}

/** Origin + path only: query strings and fragments can carry tokens or personal data. */
function cleanLocation(): string {
  return `${window.location.origin}${window.location.pathname}`;
}

function readCookie(name: string): string | undefined {
  return document.cookie
    .split("; ")
    .find((c) => c.startsWith(`${name}=`))
    ?.slice(name.length + 1);
}

function deleteCookies(match: (name: string) => boolean) {
  const host = window.location.hostname;
  const domains = ["", `; domain=${host}`, `; domain=.${host}`, `; domain=.${host.split(".").slice(-2).join(".")}`];
  for (const entry of document.cookie.split("; ")) {
    const name = entry.split("=")[0];
    if (!name || !match(name)) continue;
    for (const domain of domains) document.cookie = `${name}=; path=/; max-age=0${domain}`;
  }
}

function injectScript(src: string) {
  const script = document.createElement("script");
  script.async = true;
  script.src = src;
  document.head.appendChild(script);
}

// ---- Google Analytics 4 ------------------------------------------------------

function loadGa4(id: string) {
  if (gaLoaded) {
    window.gtag?.("consent", "update", { analytics_storage: "granted" });
    return;
  }
  gaLoaded = true;
  window.dataLayer = window.dataLayer || [];
  // gtag.js expects the `arguments` object itself, not an array.
  window.gtag = function gtag() {
    // eslint-disable-next-line prefer-rest-params
    window.dataLayer!.push(arguments);
  };
  // Consent mode: everything denied by default, then analytics granted (that's why we're here).
  // We don't run Google Ads, so the ad_* signals stay denied.
  window.gtag("consent", "default", { analytics_storage: "denied", ad_storage: "denied", ad_user_data: "denied", ad_personalization: "denied" });
  window.gtag("consent", "update", { analytics_storage: "granted" });
  window.gtag("js", new Date());
  // Page views are sent by trackPageView with a cleaned URL.
  window.gtag("config", id, { send_page_view: false });
  injectScript(`https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(id)}`);
}

function revokeAnalytics() {
  window.gtag?.("consent", "update", { analytics_storage: "denied" });
  deleteCookies((name) => name === "_gid" || name === "_ga" || name.startsWith("_ga_"));
}

function gaEvent(name: string, params: Record<string, unknown>) {
  if (analyticsOn()) window.gtag!("event", name, params);
}

// ---- Meta Pixel + Conversions API -------------------------------------------

function loadMetaPixel(id: string) {
  if (metaLoaded) {
    window.fbq?.("consent", "grant");
    return;
  }
  metaLoaded = true;
  // Meta's standard base code, minus the automatic PageView (trackPageView sends it).
  const fbq: Fbq = function (...args: unknown[]) {
    if (fbq.callMethod) fbq.callMethod(...args);
    else fbq.queue!.push(args);
  };
  fbq.push = fbq;
  fbq.loaded = true;
  fbq.version = "2.0";
  fbq.queue = [];
  window.fbq = fbq;
  if (!window._fbq) window._fbq = fbq;
  injectScript("https://connect.facebook.net/en_US/fbevents.js");
  // No automatic button-click / page-metadata events: only the five events we fire ourselves.
  fbq("set", "autoConfig", false, id);
  fbq("init", id);
}

function revokeAdvertising() {
  window.fbq?.("consent", "revoke");
  deleteCookies((name) => name === "_fbp" || name === "_fbc");
}

/** Browser Pixel + server Conversions API with one shared event id (Meta deduplicates the pair). */
function metaEvent(name: string, params: Record<string, unknown>, server: { planId?: string; method?: "email" | "google" } = {}) {
  if (!advertisingOn()) return;
  const eventId = newEventId();
  window.fbq!("track", name, params, { eventID: eventId });
  void api
    .post("/events/meta", { eventName: name, eventId, eventSourceUrl: cleanLocation(), fbp: readCookie("_fbp"), fbc: readCookie("_fbc"), ...server })
    .catch(() => undefined);
}

// ---- The events the site reports --------------------------------------------

/** The path each tracker last counted, so a consent change doesn't count the same page twice. */
let lastGaPath: string | null = null;
let lastMetaPath: string | null = null;
let currentPath: string | null = null;

/** Called on every navigation and whenever consent changes; sends at most one view per page per tracker. */
export function trackPageView(pathname: string) {
  whenConfigured(() => {
    if (pathname !== currentPath) {
      currentPath = pathname;
      lastGaPath = null;
      lastMetaPath = null;
    }
    if (analyticsOn() && lastGaPath !== pathname) {
      lastGaPath = pathname;
      gaEvent("page_view", { page_location: cleanLocation(), page_path: pathname, page_title: document.title });
    }
    if (advertisingOn() && lastMetaPath !== pathname && AD_PAGEVIEW_PATHS.has(pathname)) {
      lastMetaPath = pathname;
      metaEvent("PageView", {});
    }
  });
}

/**
 * Founding-member signup. The server reports Lead to the Conversions API (it knows whether the
 * address is new), so this returns the tracking fields to send with the form, or undefined when
 * advertising measurement is off, and `confirmLead` fires the browser side once the server accepted.
 */
export function leadTracking(): { eventId: string; eventSourceUrl: string; fbp?: string; fbc?: string } | undefined {
  if (!advertisingOn()) return undefined;
  return { eventId: newEventId(), eventSourceUrl: cleanLocation(), fbp: readCookie("_fbp"), fbc: readCookie("_fbc") };
}

export function confirmLead(tracking: { eventId: string } | undefined) {
  gaEvent("generate_lead", { lead_source: "founding_100_waitlist" });
  if (tracking && advertisingOn()) window.fbq!("track", "Lead", { content_name: "founding_100_waitlist" }, { eventID: tracking.eventId });
}

/** A new account (email+password, or a first Google sign-in). Never on a sign-in. */
export function trackSignUp(method: "email" | "google") {
  whenConfigured(() => {
    gaEvent("sign_up", { method });
    metaEvent("CompleteRegistration", { status: "complete" }, { method });
  });
}

function planParams(plan: TrackedPlan) {
  const value = Number(plan.priceUsd);
  return { value, currency: "USD", items: [{ item_id: plan.id, item_name: plan.name, price: value, quantity: 1 }] };
}

/** Checkout opened for a plan (the API accepted POST /billing/checkout). */
export function trackBeginCheckout(plan: TrackedPlan) {
  whenConfigured(() => {
    const { value, currency, items } = planParams(plan);
    gaEvent("begin_checkout", { value, currency, items });
    metaEvent("InitiateCheckout", { value, currency, content_name: plan.name, content_ids: [plan.id], content_type: "product" }, { planId: plan.id });
  });
}

/** The subscription is active. Called once per completed checkout. */
export function trackPurchase(plan: TrackedPlan) {
  whenConfigured(() => {
    const { value, currency, items } = planParams(plan);
    gaEvent("purchase", { value, currency, transaction_id: newEventId(), items });
    metaEvent("Purchase", { value, currency, content_name: plan.name, content_ids: [plan.id], content_type: "product" }, { planId: plan.id });
  });
}

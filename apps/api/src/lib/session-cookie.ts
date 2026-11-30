import type { FastifyReply, FastifyRequest } from "fastify";
import { env } from "@channelbase/config";
import { readCookie } from "./oauth-state.js";

/**
 * The session token lives in an HttpOnly cookie, so script on the page (an XSS, a compromised
 * analytics tag) can never read it, and it never has to travel in a URL for EventSource streams
 * or OAuth redirects.
 */
export const SESSION_COOKIE = "cb_session";
export const SESSION_TTL_SECONDS = 7 * 24 * 60 * 60;

// Cookie paths match the URL the browser sees, which in production carries Caddy's /api prefix.
const apiUrl = new URL(env.API_URL);
const COOKIE_PATH = apiUrl.pathname.replace(/\/$/, "") || "/";
const SECURE = apiUrl.protocol === "https:";
const APP_ORIGIN = new URL(env.APP_URL).origin;

function cookieAttrs(maxAgeSeconds: number): string {
  // Lax: sent on top-level navigations (the YouTube connect redirect) but not on cross-site
  // subrequests or form posts.
  return `Path=${COOKIE_PATH}; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSeconds}${SECURE ? "; Secure" : ""}`;
}

export function setSessionCookie(reply: FastifyReply, token: string): void {
  appendSetCookie(reply, `${SESSION_COOKIE}=${encodeURIComponent(token)}; ${cookieAttrs(SESSION_TTL_SECONDS)}`);
}

export function clearSessionCookie(reply: FastifyReply): void {
  appendSetCookie(reply, `${SESSION_COOKIE}=; ${cookieAttrs(0)}`);
}

export function readSessionCookie(request: FastifyRequest): string | undefined {
  return readCookie(request, SESSION_COOKIE) || undefined;
}

/** Keeps any Set-Cookie already on the reply (e.g. clearing the OAuth state cookie). */
function appendSetCookie(reply: FastifyReply, value: string): void {
  const existing = reply.getHeader("set-cookie");
  const list = existing === undefined ? [] : Array.isArray(existing) ? existing.map(String) : [String(existing)];
  reply.header("set-cookie", [...list, value]);
}

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/**
 * CSRF guard for cookie-authenticated requests: a state-changing request must come from our own
 * web app. SameSite=Lax already stops most cross-site sends; this also covers same-site origins
 * and older browsers. Browsers always send Origin on cross-origin and on fetch POSTs; when it's
 * missing, Sec-Fetch-Site (sent by every current browser) decides.
 */
export function isCrossSiteWrite(request: FastifyRequest): boolean {
  if (SAFE_METHODS.has(request.method)) return false;
  const origin = request.headers.origin;
  if (origin) return origin !== APP_ORIGIN;
  const fetchSite = request.headers["sec-fetch-site"];
  if (typeof fetchSite === "string") return fetchSite !== "same-origin" && fetchSite !== "same-site" && fetchSite !== "none";
  return false;
}

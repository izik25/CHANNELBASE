import crypto from "node:crypto";
import type { FastifyRequest } from "fastify";
import { env } from "@channelbase/config";

export const OAUTH_STATE_TTL_SECONDS = 10 * 60;

// Cookie paths are matched against the URL the browser sees, which in production carries the
// reverse proxy's /api prefix (deploy/Caddyfile) — so derive it from API_URL, not the route.
const apiUrl = new URL(env.API_URL);

/** Path, HttpOnly and (over https) Secure attributes for a cookie scoped to `${API}/auth${subpath}`. */
export function oauthCookieAttrs(subpath = ""): string {
  return `Path=${apiUrl.pathname.replace(/\/$/, "")}/auth${subpath}; HttpOnly${apiUrl.protocol === "https:" ? "; Secure" : ""}`;
}

export function readCookie(request: FastifyRequest, name: string): string | undefined {
  for (const part of request.headers.cookie?.split(";") ?? []) {
    const [key, ...rest] = part.trim().split("=");
    if (key === name) return decodeURIComponent(rest.join("="));
  }
  return undefined;
}

function sign(data: string): string {
  return crypto.createHmac("sha256", env.JWT_SECRET).update(data).digest("base64url");
}

/** An OAuth `state` carrying `payload`, signed so the browser can't swap in another user or channel. */
export function signState(payload: Record<string, string>): string {
  const data = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return `${data}.${sign(data)}`;
}

export function verifyState<T extends Record<string, string>>(state: string): T | null {
  const [data, signature] = state.split(".");
  if (!data || !signature) return null;
  const expected = sign(data);
  if (signature.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expected))) return null;
  try {
    return JSON.parse(Buffer.from(data, "base64url").toString("utf-8")) as T;
  } catch {
    return null;
  }
}

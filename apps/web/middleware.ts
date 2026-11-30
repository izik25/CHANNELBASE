import { NextResponse, type NextRequest } from "next/server";

/**
 * Script Content-Security-Policy with a fresh nonce per request. Next.js reads the nonce from the
 * request's CSP header and puts it on every script it renders; 'strict-dynamic' then lets those
 * scripts load others (the consent-gated GA4 and Meta Pixel tags in lib/analytics.ts), while any
 * script an attacker manages to inject into the HTML, inline or remote, is refused.
 * ('unsafe-inline' and https: are fallbacks that browsers supporting nonces ignore.)
 *
 * Works because every page renders per request: the root layout reads cookies. next.config.mjs
 * keeps the non-script directives for paths this middleware skips.
 */
export function middleware(request: NextRequest) {
  const nonce = btoa(crypto.randomUUID());
  const dev = process.env.NODE_ENV !== "production";
  const csp = [
    // React's dev overlay and fast refresh need eval; production never does.
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic' https: 'unsafe-inline'${dev ? " 'unsafe-eval'" : ""}`,
    "object-src 'none'",
    "base-uri 'self'",
    // Same as next.config.mjs, repeated in case this header replaces that one.
    "frame-ancestors 'self'",
  ].join("; ");

  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-nonce", nonce);
  requestHeaders.set("content-security-policy", csp);

  const response = NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set("content-security-policy", csp);
  return response;
}

export const config = {
  // Pages only: static files, images and prefetches don't run scripts.
  matcher: [
    {
      source: "/((?!_next/static|_next/image|favicon|icon-|apple-touch-icon|demo/|robots.txt|sitemap.xml).*)",
      missing: [
        { type: "header", key: "next-router-prefetch" },
        { type: "header", key: "purpose", value: "prefetch" },
      ],
    },
  ],
};

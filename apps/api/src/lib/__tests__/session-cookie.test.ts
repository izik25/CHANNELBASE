import { describe, expect, it } from "vitest";
import type { FastifyReply, FastifyRequest } from "fastify";
import { clearSessionCookie, isCrossSiteWrite, readSessionCookie, setSessionCookie } from "../session-cookie.js";

const req = (method: string, headers: Record<string, string> = {}) => ({ method, headers }) as unknown as FastifyRequest;

function fakeReply() {
  const headers: Record<string, unknown> = {};
  return {
    headers,
    getHeader: (name: string) => headers[name.toLowerCase()],
    header(name: string, value: unknown) {
      headers[name.toLowerCase()] = value;
      return this;
    },
  };
}

describe("isCrossSiteWrite", () => {
  it("lets reads through from anywhere", () => {
    expect(isCrossSiteWrite(req("GET", { origin: "https://evil.example" }))).toBe(false);
  });

  it("allows writes from the app's own origin", () => {
    expect(isCrossSiteWrite(req("POST", { origin: "http://localhost:3000" }))).toBe(false);
  });

  it("blocks writes from another origin", () => {
    expect(isCrossSiteWrite(req("POST", { origin: "https://evil.example" }))).toBe(true);
    expect(isCrossSiteWrite(req("DELETE", { origin: "null" }))).toBe(true);
  });

  it("falls back to Sec-Fetch-Site when there is no Origin", () => {
    expect(isCrossSiteWrite(req("POST", { "sec-fetch-site": "cross-site" }))).toBe(true);
    expect(isCrossSiteWrite(req("POST", { "sec-fetch-site": "same-origin" }))).toBe(false);
  });
});

describe("session cookie", () => {
  it("is HttpOnly, SameSite=Lax and keeps other Set-Cookie headers", () => {
    const reply = fakeReply();
    reply.header("set-cookie", "cb_oauth_state=; Max-Age=0");
    setSessionCookie(reply as unknown as FastifyReply, "tok.en");
    const cookies = reply.headers["set-cookie"] as string[];
    expect(cookies).toHaveLength(2);
    expect(cookies[1]).toMatch(/^cb_session=tok\.en; .*HttpOnly; SameSite=Lax; Max-Age=604800/);
  });

  it("clears with Max-Age=0", () => {
    const reply = fakeReply();
    clearSessionCookie(reply as unknown as FastifyReply);
    expect(reply.headers["set-cookie"]).toEqual([expect.stringMatching(/^cb_session=; .*Max-Age=0/)]);
  });

  it("reads the cookie back", () => {
    expect(readSessionCookie(req("GET", { cookie: "a=1; cb_session=abc.def; b=2" }))).toBe("abc.def");
    expect(readSessionCookie(req("GET", { cookie: "a=1" }))).toBeUndefined();
  });
});

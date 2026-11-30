import { describe, expect, it } from "vitest";
import { scrubUrl } from "../log-safety.js";

describe("scrubUrl", () => {
  it("redacts session tokens and OAuth values from logged URLs", () => {
    const scrubbed = scrubUrl("/channels/c1/build-status?token=eyJhbGciOi.secret.sig&x=1");
    expect(scrubbed).not.toContain("eyJhbGciOi");
    expect(scrubbed).toContain("x=1");
    expect(scrubUrl("/auth/google/callback?code=4/abc&state=xyz")).not.toMatch(/abc|xyz/);
  });

  it("leaves URLs without credentials alone", () => {
    expect(scrubUrl("/health")).toBe("/health");
    expect(scrubUrl("/assets?channelId=c1")).toBe("/assets?channelId=c1");
  });
});

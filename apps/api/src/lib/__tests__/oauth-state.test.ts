import { describe, expect, it } from "vitest";
import { signState, verifyState } from "../oauth-state.js";

describe("signState / verifyState", () => {
  it("round-trips the payload", () => {
    const payload = { n: "nonce", u: "user-1", c: "channel-1" };
    expect(verifyState(signState(payload))).toEqual(payload);
  });

  it("rejects a state whose payload was swapped", () => {
    const [, signature] = signState({ n: "nonce", u: "user-1", c: "channel-1" }).split(".");
    const forged = `${Buffer.from(JSON.stringify({ n: "nonce", u: "user-2", c: "channel-2" })).toString("base64url")}.${signature}`;
    expect(verifyState(forged)).toBeNull();
  });

  it("rejects malformed input", () => {
    expect(verifyState("not-a-state")).toBeNull();
    expect(verifyState("abc.def")).toBeNull();
  });
});

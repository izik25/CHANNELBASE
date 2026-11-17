import { afterEach, describe, expect, it, vi } from "vitest";
import { ReplicateClient, throttleDelayMs } from "../util/replicate.js";

describe("throttleDelayMs", () => {
  it("uses the Retry-After header first", () => {
    expect(throttleDelayMs("7", "{}", 0, () => 0)).toBe(7000);
  });

  it("falls back to retry_after in the body, then to 10s", () => {
    expect(throttleDelayMs(null, '{"retry_after":9}', 0, () => 0)).toBe(9000);
    expect(throttleDelayMs(null, "not json", 0, () => 0)).toBe(10_000);
  });

  it("spreads retries out more with each attempt and caps at a minute", () => {
    expect(throttleDelayMs("10", "", 2, () => 1)).toBe(10_000 + 12_000);
    expect(throttleDelayMs("120", "", 0, () => 0)).toBe(60_000);
  });
});

describe("ReplicateClient throttling", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("waits and retries a 429 instead of failing", async () => {
    vi.useFakeTimers();
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response('{"detail":"Request was throttled.","retry_after":1}', { status: 429 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ urls: { get: "https://example.com/file" } }), { status: 201 }));
    vi.stubGlobal("fetch", fetchMock);

    const client = new ReplicateClient("token", "replicate-test");
    const upload = client.uploadFile(Buffer.from("x"), "x.png", "image/png");
    await vi.advanceTimersByTimeAsync(10_000);

    await expect(upload).resolves.toBe("https://example.com/file");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("still fails on other errors without retrying", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response("bad input", { status: 422 }));
    vi.stubGlobal("fetch", fetchMock);
    const client = new ReplicateClient("token", "replicate-test");
    await expect(client.uploadFile(Buffer.from("x"), "x.png", "image/png")).rejects.toThrow(/422/);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

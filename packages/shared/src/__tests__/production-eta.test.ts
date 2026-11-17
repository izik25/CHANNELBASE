import { describe, expect, it } from "vitest";
import { DEFAULT_JOB_SECONDS, EPISODE_JOB_CHAIN, remainingChainMs } from "../production-eta";

const total = EPISODE_JOB_CHAIN.reduce((sum, job) => sum + DEFAULT_JOB_SECONDS[job] * 1000, 0);

describe("remainingChainMs", () => {
  it("is the whole chain when the first job just started", () => {
    expect(remainingChainMs(DEFAULT_JOB_SECONDS, 0, 0)).toBe(total);
  });

  it("subtracts time already spent in the current job", () => {
    const videoIndex = EPISODE_JOB_CHAIN.indexOf("GENERATE_VIDEO");
    const fromVideo = EPISODE_JOB_CHAIN.slice(videoIndex).reduce((sum, job) => sum + DEFAULT_JOB_SECONDS[job] * 1000, 0);
    expect(remainingChainMs(DEFAULT_JOB_SECONDS, videoIndex, 60_000)).toBe(fromVideo - 60_000);
  });

  it("never lets a job that runs long count below zero", () => {
    const last = EPISODE_JOB_CHAIN.length - 1;
    expect(remainingChainMs(DEFAULT_JOB_SECONDS, last, 10 * 60 * 60 * 1000)).toBe(0);
    const videoIndex = EPISODE_JOB_CHAIN.indexOf("GENERATE_VIDEO");
    const after = EPISODE_JOB_CHAIN.slice(videoIndex + 1).reduce((sum, job) => sum + DEFAULT_JOB_SECONDS[job] * 1000, 0);
    expect(remainingChainMs(DEFAULT_JOB_SECONDS, videoIndex, 60 * 60 * 1000)).toBe(after);
  });

  it("is zero once every job is done", () => {
    expect(remainingChainMs(DEFAULT_JOB_SECONDS, EPISODE_JOB_CHAIN.length, 0)).toBe(0);
  });
});

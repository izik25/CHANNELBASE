import { describe, expect, it } from "vitest";
import { autopilotSlotTime, autopilotVideosDue, nextAutopilotSlot, type AutopilotAllowance } from "../autopilot.js";

const DAY = 24 * 60 * 60 * 1000;
const start = new Date("2026-11-01T00:00:00Z");
const allowance: AutopilotAllowance = { periodStart: start, periodEnd: new Date(start.getTime() + 28 * DAY), limit: 4 };

describe("autopilot pacing", () => {
  it("allows the first video the moment the period starts", () => {
    expect(autopilotVideosDue(allowance, start)).toBe(1);
  });

  it("spreads the plan evenly over the period", () => {
    expect(autopilotVideosDue(allowance, new Date(start.getTime() + 6 * DAY))).toBe(1);
    expect(autopilotVideosDue(allowance, new Date(start.getTime() + 7 * DAY))).toBe(2);
    expect(autopilotVideosDue(allowance, new Date(start.getTime() + 21 * DAY))).toBe(4);
  });

  it("never allows more than the plan's limit", () => {
    expect(autopilotVideosDue(allowance, new Date(start.getTime() + 60 * DAY))).toBe(4);
  });

  it("allows nothing before the period or without videos", () => {
    expect(autopilotVideosDue(allowance, new Date(start.getTime() - DAY))).toBe(0);
    expect(autopilotVideosDue({ ...allowance, limit: 0 }, start)).toBe(0);
  });

  it("reports the next slot from the number already started", () => {
    expect(nextAutopilotSlot(allowance, 0)).toEqual(start);
    expect(nextAutopilotSlot(allowance, 2)).toEqual(new Date(start.getTime() + 14 * DAY));
    expect(nextAutopilotSlot(allowance, 4)).toBeNull();
    expect(autopilotSlotTime(allowance, 1)).toEqual(new Date(start.getTime() + 7 * DAY));
  });
});

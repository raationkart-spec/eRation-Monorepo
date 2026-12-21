import { describe, it, expect } from "vitest";
import { addDays, daysInRange, istDateStr, istDayStartUtc, istRangeBounds, resolvePreset } from "@/lib/reports/ist";

describe("IST date helpers", () => {
  it("converts IST midnight to the previous day 18:30 UTC", () => {
    expect(istDayStartUtc("2026-12-01").toISOString()).toBe("2026-11-30T18:30:00.000Z");
  });

  it("istDateStr handles the IST midnight edge", () => {
    expect(istDateStr(new Date("2026-12-01T18:29:59.999Z"))).toBe("2026-12-01");
    expect(istDateStr(new Date("2026-12-01T18:30:00.000Z"))).toBe("2026-12-02");
  });

  it("range bounds are [start, endExclusive) over whole IST days", () => {
    const { start, endExclusive } = istRangeBounds("2026-12-01", "2026-12-21");
    expect(start.toISOString()).toBe("2026-11-30T18:30:00.000Z");
    expect(endExclusive.toISOString()).toBe("2026-12-21T18:30:00.000Z");
    expect(daysInRange("2026-12-01", "2026-12-21")).toBe(21);
  });

  it("rejects invalid dates and reversed ranges", () => {
    expect(() => istDayStartUtc("2026-02-30")).toThrow();
    expect(() => istRangeBounds("2026-12-02", "2026-12-01")).toThrow();
  });

  it("addDays crosses month and year boundaries", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2028-03-01", -1)).toBe("2028-02-29");
  });

  it("today/yesterday use the IST date even when UTC is still the previous day", () => {
    const now = new Date("2026-12-01T20:00:00Z"); // 01:30 IST on Dec 2
    expect(resolvePreset("today", now)).toEqual({ from: "2026-12-02", to: "2026-12-02" });
    expect(resolvePreset("yesterday", now)).toEqual({ from: "2026-12-01", to: "2026-12-01" });
  });

  it("this week starts Monday", () => {
    // 2026-12-21 is a Monday; 2026-12-20 a Sunday
    expect(resolvePreset("this_week", new Date("2026-12-21T05:00:00Z"))).toEqual({ from: "2026-12-21", to: "2026-12-21" });
    expect(resolvePreset("this_week", new Date("2026-12-20T05:00:00Z"))).toEqual({ from: "2026-12-14", to: "2026-12-20" });
  });

  it("this month / last month at month and year boundaries", () => {
    const now = new Date("2027-01-01T00:10:00+05:30");
    expect(resolvePreset("this_month", now)).toEqual({ from: "2027-01-01", to: "2027-01-01" });
    expect(resolvePreset("last_month", now)).toEqual({ from: "2026-12-01", to: "2026-12-31" });
    expect(resolvePreset("last_month", new Date("2028-03-15T10:00:00Z"))).toEqual({ from: "2028-02-01", to: "2028-02-29" });
    expect(resolvePreset("last_month", new Date("2026-12-31T20:00:00Z"))).toEqual({ from: "2026-12-01", to: "2026-12-31" });
  });

  it("last 7 / 30 days are inclusive of today", () => {
    const now = new Date("2026-12-21T10:00:00Z");
    expect(resolvePreset("last_7_days", now)).toEqual({ from: "2026-12-15", to: "2026-12-21" });
    expect(resolvePreset("last_30_days", now)).toEqual({ from: "2026-11-22", to: "2026-12-21" });
  });
});

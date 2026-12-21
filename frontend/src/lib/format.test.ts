import { describe, expect, it } from "vitest";
import { formatClock, formatDuration, formatMiles } from "./format";

describe("formatDuration", () => {
  it("shows minutes, then hours and minutes", () => {
    expect(formatDuration(20)).toBe("<1 min");
    expect(formatDuration(25 * 60)).toBe("25 min");
    expect(formatDuration(8 * 3600 + 3 * 60)).toBe("8h 03m");
  });
});

describe("formatMiles", () => {
  it("rounds and groups thousands", () => {
    expect(formatMiles(442.9)).toBe("443 mi");
    expect(formatMiles(1234.4)).toBe("1,234 mi");
  });
});

describe("formatClock", () => {
  it("shows the moment in the local zone of the place", () => {
    expect(formatClock("2026-12-22T15:00:00Z", "America/Denver")).toBe("Tue 8:00 AM MST");
    expect(formatClock("2026-12-22T15:00:00Z", "America/Denver", { withZone: false })).toBe(
      "Tue 8:00 AM",
    );
  });
});

import { DateTime } from "luxon";
import { describe, expect, it } from "vitest";
import {
  departureProblem,
  localToInstant,
  nextQuarterHour,
  notBeforeNow,
  refreshDeparture,
  zoneAbbreviation,
} from "./time";

describe("localToInstant", () => {
  it("reads the wall-clock time in the origin's zone", () => {
    expect(localToInstant("2026-12-22T08:00", "America/Denver")).toBe("2026-12-22T15:00:00.000Z");
    expect(localToInstant("2026-07-01T08:00", "America/Denver")).toBe("2026-07-01T14:00:00.000Z");
    expect(localToInstant("2026-12-22T08:00", "America/New_York")).toBe("2026-12-22T13:00:00.000Z");
  });

  it("returns null for an empty or broken input", () => {
    expect(localToInstant("", "America/Denver")).toBeNull();
    expect(localToInstant("not a date", "America/Denver")).toBeNull();
  });
});

describe("notBeforeNow", () => {
  const now = Date.parse("2026-12-22T15:00:00Z");
  it("moves a moment that has passed to the present and leaves others alone", () => {
    expect(notBeforeNow("2026-12-22T07:45:00-07:00", now)).toBe("2026-12-22T15:00:00.000Z");
    expect(notBeforeNow("2026-12-22T08:15:00-07:00", now)).toBe("2026-12-22T08:15:00-07:00");
  });
});

describe("refreshDeparture", () => {
  const now = Date.parse("2026-12-22T15:00:00Z");
  it("keeps a recent departure and replaces a stale one", () => {
    expect(refreshDeparture("2026-12-22T14:55:00Z", now)).toBe("2026-12-22T14:55:00Z");
    expect(refreshDeparture("2026-12-22T14:40:00Z", now)).toBe("2026-12-22T15:00:00.000Z");
  });
});

describe("departureProblem", () => {
  const now = Date.parse("2026-12-22T15:00:00Z");
  it("allows a departure from about now to a week ahead", () => {
    expect(departureProblem("2026-12-22T14:50:00Z", now)).toBeNull();
    expect(departureProblem("2026-12-29T15:00:00Z", now)).toBeNull();
    expect(departureProblem("2026-12-22T14:40:00Z", now)).toBe("past");
    expect(departureProblem("2026-12-29T15:15:00Z", now)).toBe("far");
  });
});

describe("nextQuarterHour", () => {
  it("rounds up to the next quarter hour in the zone", () => {
    const now = DateTime.fromISO("2026-12-22T15:07:30Z");
    expect(nextQuarterHour("America/Denver", now)).toBe("2026-12-22T08:15");
  });

  it("always lands in the future", () => {
    const now = DateTime.fromISO("2026-12-22T15:00:00Z");
    expect(nextQuarterHour("America/Denver", now)).toBe("2026-12-22T08:15");
  });
});

describe("zoneAbbreviation", () => {
  it("follows daylight saving time", () => {
    expect(zoneAbbreviation("America/Chicago", DateTime.fromISO("2026-12-22T12:00:00Z"))).toBe(
      "CST",
    );
    expect(zoneAbbreviation("America/Chicago", DateTime.fromISO("2026-07-01T12:00:00Z"))).toBe(
      "CDT",
    );
  });
});

import { DateTime } from "luxon";

/** The format of an <input type="datetime-local"> value. */
const INPUT_FORMAT = "yyyy-LL-dd'T'HH:mm";

export const BROWSER_ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone;

/**
 * Wall-clock time from a datetime-local input, read in `zone` (the origin's time
 * zone), as an instant in UTC: "2026-12-22T08:00" in Denver is "2026-12-22T15:00:00.000Z".
 */
export function localToInstant(local: string, zone: string): string | null {
  const moment = DateTime.fromISO(local, { zone });
  return moment.isValid ? moment.toJSDate().toISOString() : null;
}

/** What the clock on the wall in `zone` shows, now or some days ahead, for a datetime-local input. */
export function wallClock(zone: string, daysAhead = 0): string {
  return DateTime.now().setZone(zone).plus({ days: daysAhead }).toFormat(INPUT_FORMAT);
}

/** The moment itself, or the present if it has already passed. */
export function notBeforeNow(iso: string, now: number = Date.now()): string {
  return Date.parse(iso) < now ? new Date(now).toISOString() : iso;
}

/**
 * The departure to use when an open plan is refreshed: unchanged, so results stay
 * comparable, unless it has slipped so far into the past that the truck would leave now.
 */
export function refreshDeparture(iso: string, now: number = Date.now()): string {
  const tenMinutes = 10 * 60_000;
  return Date.parse(iso) < now - tenMinutes ? new Date(now).toISOString() : iso;
}

/** How far ahead a trip can leave: the forecast has to reach its end and 48 hours besides. */
export const DAYS_AHEAD = 7;

/** Whether the server takes a departure, which allows a form that was left open for a while. */
export function departureProblem(iso: string, now: number = Date.now()): "past" | "far" | null {
  const minutesAhead = (Date.parse(iso) - now) / 60_000;
  if (minutesAhead < -15) return "past";
  return minutesAhead > DAYS_AHEAD * 24 * 60 ? "far" : null;
}

/** The next quarter hour in `zone`, ready for a datetime-local input. */
export function nextQuarterHour(zone: string, now: DateTime = DateTime.now()): string {
  const local = now.setZone(zone).startOf("minute");
  return local.plus({ minutes: 15 - (local.minute % 15) }).toFormat(INPUT_FORMAT);
}

/** "MST", "CDT"…: the zone's abbreviation at a given moment. */
export function zoneAbbreviation(zone: string, at: DateTime = DateTime.now()): string {
  return at.setZone(zone).toFormat("ZZZZ");
}

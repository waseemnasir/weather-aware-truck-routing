import { DateTime } from "luxon";

export function formatDuration(seconds: number): string {
  const minutes = Math.round(seconds / 60);
  if (minutes < 1) return "<1 min";
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return hours ? `${hours}h ${String(rest).padStart(2, "0")}m` : `${rest} min`;
}

export function formatMiles(miles: number): string {
  return `${Math.round(miles).toLocaleString("en-US")} mi`;
}

export function formatPounds(pounds: number): string {
  return `${pounds.toLocaleString("en-US")} lb`;
}

/**
 * A moment shown in the time zone of the place it happens, e.g. "Tue 2:40 PM MST".
 * Leave the zone name out when it is already shown nearby, e.g. in a column header.
 */
export function formatClock(
  iso: string,
  zone?: string | null,
  { withZone = true }: { withZone?: boolean } = {},
): string {
  const moment = DateTime.fromISO(iso, { zone: zone ?? "UTC" });
  return moment.toFormat(withZone ? "ccc h:mm a ZZZZ" : "ccc h:mm a");
}

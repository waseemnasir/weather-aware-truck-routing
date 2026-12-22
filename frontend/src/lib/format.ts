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

// Building an Intl formatter is slow and using one is fast, and tables show hundreds of times.
const clocks = new Map<string, Intl.DateTimeFormat>();

function clockIn(zone: string, withZone: boolean): Intl.DateTimeFormat {
  const key = `${zone} ${withZone}`;
  let clock = clocks.get(key);
  if (!clock) {
    clock = new Intl.DateTimeFormat("en-US", {
      timeZone: zone,
      weekday: "short",
      hour: "numeric",
      minute: "2-digit",
      timeZoneName: withZone ? "short" : undefined,
    });
    clocks.set(key, clock);
  }
  return clock;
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
  // Browsers write "Tue, 2:40\u202fPM"; drop the comma and use an ordinary space.
  const text = clockIn(zone ?? "UTC", withZone).format(new Date(iso));
  return text.replace(",", "").replace(/\u202f/g, " ");
}

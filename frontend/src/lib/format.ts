export function formatDuration(seconds: number): string {
  const minutes = Math.round(seconds / 60);
  if (minutes < 1) return "<1 min";
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return hours ? `${hours}h ${String(rest).padStart(2, "0")}m` : `${rest} min`;
}

/** To a whole number, with its thousands grouped. */
export function formatCount(value: number): string {
  return Math.round(value).toLocaleString("en-US");
}

export function formatMiles(miles: number): string {
  return miles > 0 && miles < 0.5 ? "<1 mi" : `${formatCount(miles)} mi`;
}

export function formatPounds(pounds: number): string {
  return `${formatCount(pounds)} lb`;
}

// Building an Intl formatter is slow and using one is fast, and tables show hundreds of times.
const clocks = new Map<string, Intl.DateTimeFormat>();

function clockIn(zone: string): Intl.DateTimeFormat {
  let clock = clocks.get(zone);
  if (!clock) {
    clock = new Intl.DateTimeFormat("en-US", {
      timeZone: zone,
      weekday: "short",
      hour: "numeric",
      minute: "2-digit",
      timeZoneName: "short",
    });
    clocks.set(zone, clock);
  }
  return clock;
}

/** A moment shown in the time zone of the place it happens, e.g. "Tue 2:40 PM MST". */
export function formatClock(iso: string, zone?: string | null): string {
  // Browsers write "Tue, 2:40\u202fPM"; drop the comma and use an ordinary space.
  const text = clockIn(zone ?? "UTC").format(new Date(iso));
  return text.replace(",", "").replace(/\u202f/g, " ");
}

/** The town in the name of a place: "Orange" in "Lahore Road, Orange, VA". */
export function townOf(label: string): string {
  return label.split(", ").at(-2) ?? label;
}

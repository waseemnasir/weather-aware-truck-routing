import { DateTime } from "luxon";
import { useState, type FormEvent } from "react";
import { useTimezone } from "../api/queries";
import type { Place, PlanRequest } from "../api/types";
import { formatPounds } from "../lib/format";
import {
  BROWSER_ZONE,
  localToInstant,
  nextQuarterHour,
  notBeforeNow,
  zoneAbbreviation,
} from "../lib/time";
import { PlaceInput } from "./PlaceInput";

const INTERVALS = [10, 25, 50] as const;
type Interval = (typeof INTERVALS)[number];
const LOAD_PRESETS = [20_000, 35_000, 45_000];
const MAX_LOAD_LB = 80_000;

const EXAMPLES: { name: string; origin: Place; destination: Place }[] = [
  {
    name: "Denver → Salt Lake City",
    origin: { label: "Denver, CO", lat: 39.7392, lon: -104.9903, kind: "city" },
    destination: { label: "Salt Lake City, UT", lat: 40.7608, lon: -111.891, kind: "city" },
  },
  {
    name: "Dallas → Chicago",
    origin: { label: "Dallas, TX", lat: 32.7767, lon: -96.797, kind: "city" },
    destination: { label: "Chicago, IL", lat: 41.8781, lon: -87.6298, kind: "city" },
  },
  {
    name: "Los Angeles → Phoenix",
    origin: { label: "Los Angeles, CA", lat: 34.0522, lon: -118.2437, kind: "city" },
    destination: { label: "Phoenix, AZ", lat: 33.4484, lon: -112.074, kind: "city" },
  },
];

export interface TripLabels {
  origin: string;
  destination: string;
}

interface TripFormProps {
  busy: boolean;
  onPlan: (request: PlanRequest, labels: TripLabels) => void;
  /** Checks the weather of the current plan more or less often. */
  onResample: (intervalMiles: number) => void;
}

export function TripForm({ busy, onPlan, onResample }: TripFormProps) {
  const [origin, setOrigin] = useState<Place | null>(null);
  const [destination, setDestination] = useState<Place | null>(null);
  const [loadText, setLoadText] = useState("35000");
  const [interval, setIntervalMiles] = useState<Interval>(25);
  const [showErrors, setShowErrors] = useState(false);

  // Departure is typed in the origin's local time; the origin decides the zone.
  const timezone = useTimezone(origin);
  const zone = timezone.data?.timezone ?? BROWSER_ZONE;
  const [departure, setDeparture] = useState(() => nextQuarterHour(BROWSER_ZONE));
  const [departureEdited, setDepartureEdited] = useState(false);
  const [departureZone, setDepartureZone] = useState(zone);
  if (zone !== departureZone) {
    setDepartureZone(zone);
    if (!departureEdited) setDeparture(nextQuarterHour(zone));
  }

  const load = Number(loadText);
  const loadValid =
    loadText.trim() !== "" && Number.isFinite(load) && load >= 0 && load <= MAX_LOAD_LB;

  /** An untouched departure means "as soon as possible", so it never slips into the past. */
  function departureToSend(): string | null {
    const instant = localToInstant(departure, zone);
    return instant && !departureEdited ? notBeforeNow(instant) : instant;
  }

  function request(): PlanRequest | null {
    const leaveAt = departureToSend();
    if (!origin || !destination || !loadValid || !leaveAt) return null;
    return {
      origin: { lat: origin.lat, lon: origin.lon },
      destination: { lat: destination.lat, lon: destination.lon },
      departure: leaveAt,
      load_lb: load,
      interval_miles: interval,
    };
  }

  function submit(next: PlanRequest | null, from = origin, to = destination) {
    if (!next || !from || !to) {
      setShowErrors(true);
      return;
    }
    setShowErrors(false);
    onPlan(next, { origin: from.label, destination: to.label });
  }

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    submit(request());
  }

  function chooseInterval(miles: Interval) {
    setIntervalMiles(miles);
    onResample(miles);
  }

  function tryExample(example: (typeof EXAMPLES)[number]) {
    setOrigin(example.origin);
    setDestination(example.destination);
    setDepartureEdited(false);
    if (!loadValid) {
      setShowErrors(true);
      return;
    }
    submit(
      {
        origin: { lat: example.origin.lat, lon: example.origin.lon },
        destination: { lat: example.destination.lat, lon: example.destination.lon },
        departure: new Date().toISOString(), // leave now
        load_lb: load,
        interval_miles: interval,
      },
      example.origin,
      example.destination,
    );
  }

  const city = origin?.label.split(",")[0];
  const zoneName = zoneAbbreviation(zone);
  let zoneLabel = `Your time zone (${zoneName}) until you pick an origin`;
  if (city && timezone.data) zoneLabel = `Local time in ${city} (${zoneName})`;
  else if (city && timezone.isError)
    zoneLabel = `Your time zone (${zoneName}): ${city}'s is unavailable`;
  else if (city) zoneLabel = `Looking up the time zone in ${city}…`;

  return (
    <form onSubmit={onSubmit} className="space-y-4" noValidate>
      <div className="space-y-2">
        <PlaceInput
          label="Origin"
          value={origin}
          onChange={setOrigin}
          placeholder="City or address, e.g. Denver, CO"
          invalid={showErrors && !origin}
        />
        <div className="flex justify-end">
          <button
            type="button"
            onClick={() => {
              setOrigin(destination);
              setDestination(origin);
            }}
            className="rounded-md px-2 py-0.5 text-xs text-slate-500 hover:bg-slate-100 hover:text-slate-800"
            aria-label="Swap origin and destination"
          >
            ⇅ Swap
          </button>
        </div>
        <PlaceInput
          label="Destination"
          value={destination}
          onChange={setDestination}
          placeholder="City or address, e.g. Salt Lake City, UT"
          invalid={showErrors && !destination}
        />
        {showErrors && (!origin || !destination) && (
          <p className="text-xs text-red-600">Choose both places from the suggestions.</p>
        )}
      </div>

      <div>
        <div className="mb-1 flex items-baseline justify-between">
          <label htmlFor="departure" className="text-xs font-medium text-slate-600">
            Departure
          </label>
          <button
            type="button"
            onClick={() => {
              setDeparture(DateTime.now().setZone(zone).toFormat("yyyy-LL-dd'T'HH:mm"));
              setDepartureEdited(true);
            }}
            className="text-xs text-sky-700 hover:underline"
          >
            Leave now
          </button>
        </div>
        <input
          id="departure"
          type="datetime-local"
          value={departure}
          onChange={(event) => {
            setDeparture(event.target.value);
            setDepartureEdited(true);
          }}
          className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 shadow-xs outline-none focus:border-sky-500 focus:ring-2 focus:ring-sky-500/20"
        />
        <p className="mt-1 text-xs text-slate-500">{zoneLabel}</p>
      </div>

      <div>
        <label htmlFor="load" className="mb-1 block text-xs font-medium text-slate-600">
          Load weight
        </label>
        <div className="relative">
          <input
            id="load"
            type="number"
            inputMode="numeric"
            min={0}
            max={MAX_LOAD_LB}
            step={1000}
            value={loadText}
            onChange={(event) => setLoadText(event.target.value)}
            aria-invalid={!loadValid || undefined}
            className={`w-full rounded-lg border bg-white px-3 py-2 pr-10 text-sm text-slate-900 shadow-xs outline-none focus:border-sky-500 focus:ring-2 focus:ring-sky-500/20 ${
              loadValid ? "border-slate-300" : "border-red-400"
            }`}
          />
          <span className="pointer-events-none absolute inset-y-0 right-3 grid place-items-center text-xs text-slate-400">
            lb
          </span>
        </div>
        <div className="mt-1.5 flex flex-wrap gap-1.5">
          {LOAD_PRESETS.map((preset) => (
            <button
              key={preset}
              type="button"
              onClick={() => setLoadText(String(preset))}
              className={`rounded-full border px-2 py-0.5 text-xs ${
                load === preset
                  ? "border-slate-800 bg-slate-800 text-white"
                  : "border-slate-300 text-slate-600 hover:border-slate-400"
              }`}
            >
              {formatPounds(preset)}
            </button>
          ))}
        </div>
        {!loadValid && (
          <p className="mt-1 text-xs text-red-600">
            Enter a load between 0 and {formatPounds(MAX_LOAD_LB)}.
          </p>
        )}
      </div>

      <fieldset>
        <legend className="mb-1 text-xs font-medium text-slate-600">Check the weather every</legend>
        <div className="grid grid-cols-3 rounded-lg bg-slate-100 p-0.5" role="radiogroup">
          {INTERVALS.map((miles) => (
            <button
              key={miles}
              type="button"
              role="radio"
              aria-checked={interval === miles}
              onClick={() => chooseInterval(miles)}
              className={`rounded-md py-1.5 text-sm transition ${
                interval === miles
                  ? "bg-white font-medium text-slate-900 shadow-sm"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              {miles} mi
            </button>
          ))}
        </div>
      </fieldset>

      <button
        type="submit"
        disabled={busy || timezone.isLoading} // the departure means nothing without its zone
        className="w-full rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-slate-800 disabled:cursor-wait disabled:opacity-70"
      >
        {busy ? "Planning…" : "Find the safest route"}
      </button>

      <div>
        <p className="mb-1.5 text-xs text-slate-500">Or try a trip:</p>
        <div className="flex flex-wrap gap-1.5">
          {EXAMPLES.map((example) => (
            <button
              key={example.name}
              type="button"
              disabled={busy}
              onClick={() => tryExample(example)}
              className="rounded-full border border-slate-300 px-2.5 py-1 text-xs text-slate-700 hover:border-slate-400 hover:bg-slate-50 disabled:opacity-60"
            >
              {example.name}
            </button>
          ))}
        </div>
      </div>
    </form>
  );
}

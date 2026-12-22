import { useEffect, useEffectEvent, useState } from "react";
import { usePreparePlan, useTimezone } from "../api/queries";
import type { Place, PlanRequest } from "../api/types";
import type { ExampleTrip } from "../lib/examples";
import {
  BROWSER_ZONE,
  departureProblem,
  localToInstant,
  nextQuarterHour,
  notBeforeNow,
  wallClock,
} from "../lib/time";

export const MAX_LOAD_LB = 80_000;
const PREPARE_AFTER_MS = 600;

/** A trip to plan: what the server needs, and the places by name. */
export interface Trip {
  origin: Place;
  destination: Place;
  request: PlanRequest;
}

export type TripFormState = ReturnType<typeof useTripForm>;

/** Everything the trip form knows. It lives above the form, because the map shows it too. */
export function useTripForm(onPlan: (trip: Trip) => void) {
  const [origin, setOrigin] = useState<Place | null>(null);
  const [destination, setDestination] = useState<Place | null>(null);
  const [loadText, setLoadText] = useState("35000");
  const [interval, setIntervalMiles] = useState(25);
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
  // "As soon as possible" is the same moment everywhere. A time that was typed in means
  // nothing without its zone.
  const ready = !departureEdited || !timezone.isLoading;

  /** The moment of departure, seen from now, and what is wrong with it. */
  function readDeparture() {
    const typed = localToInstant(departure, zone);
    if (!typed) return { instant: null, problem: "empty" } as const;
    // Untouched, it means "as soon as possible" and never slips into the past.
    const instant = departureEdited ? typed : notBeforeNow(typed);
    return { instant, problem: ready ? departureProblem(instant) : null };
  }

  const load = Number(loadText);
  const loadValid =
    loadText.trim() !== "" && Number.isFinite(load) && load >= 0 && load <= MAX_LOAD_LB;

  function build(from: Place | null, to: Place | null): Trip | null {
    const { instant, problem } = readDeparture();
    if (!from || !to || !loadValid || !instant || problem) return null;
    return {
      origin: from,
      destination: to,
      request: {
        origin: { lat: from.lat, lon: from.lon },
        destination: { lat: to.lat, lon: to.lon },
        departure: instant,
        load_lb: load,
        interval_miles: interval,
      },
    };
  }

  function submit(from = origin, to = destination) {
    const trip = build(from, to);
    setShowErrors(!trip);
    if (trip) onPlan(trip);
  }

  // A complete form is a good moment to start planning, ahead of the click.
  const preparePlan = usePreparePlan();
  const prepare = useEffectEvent(() => {
    const trip = build(origin, destination);
    if (trip) preparePlan(trip.request);
  });
  useEffect(() => {
    if (!origin || !destination || !ready) return;
    const timer = setTimeout(() => prepare(), PREPARE_AFTER_MS);
    return () => clearTimeout(timer);
  }, [origin, destination, departure, zone, loadText, interval, ready]);

  return {
    origin,
    setOrigin,
    destination,
    setDestination,
    swapPlaces() {
      setOrigin(destination);
      setDestination(origin);
    },
    departure,
    setDeparture(local: string) {
      setDeparture(local);
      setDepartureEdited(true);
    },
    leaveNow() {
      setDeparture(wallClock(zone));
      setDepartureEdited(false);
    },
    departureProblem: readDeparture().problem,
    zone,
    zoneState: timezone.status,
    ready,
    loadText,
    setLoadText,
    load,
    loadValid,
    interval,
    setIntervalMiles,
    showErrors,
    submit,
    tryExample({ origin: from, destination: to }: ExampleTrip) {
      setOrigin(from);
      setDestination(to);
      submit(from, to);
    },
  };
}

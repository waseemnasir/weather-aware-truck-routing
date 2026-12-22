import { TriangleAlert, X } from "lucide-react";
import {
  Suspense,
  lazy,
  useDeferredValue,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { ApiError } from "./api/client";
import { isWaiting, sameEnds, usePlan, useTimezone } from "./api/queries";
import { useServerStarting } from "./api/server";
import type { CheckpointRef, Plan } from "./api/types";
import { CheckpointTable } from "./components/CheckpointTable";
import { Collapse } from "./components/Collapse";
import { MapBoundary } from "./components/MapBoundary";
import { PlanSkeleton } from "./components/PlanSkeleton";
import { RouteCard } from "./components/RouteCard";
import { RouteSign } from "./components/RouteSign";
import { SamplingControl } from "./components/SamplingControl";
import { TripBar } from "./components/TripBar";
import { TripForm } from "./components/TripForm";
import { useTripForm, type Trip } from "./hooks/useTripForm";
import { formatClock, formatPounds } from "./lib/format";
import { BROWSER_ZONE, refreshDeparture } from "./lib/time";

const TripMap = lazy(() => import("./map/TripMap"));

const STARTING =
  "Starting the server. It sleeps when nobody uses it, so the first answer can take a minute.";
const BUSY = "The weather service is busy. It answers again within a minute…";

export function App() {
  const [trip, setTrip] = useState<Trip | null>(null);
  const planQuery = usePlan(trip?.request ?? null);
  const plan = planQuery.data;
  const planning = planQuery.isFetching;
  const starting = useServerStarting();
  const zone = useTimezone(trip?.origin ?? null).data?.timezone ?? BROWSER_ZONE;

  const form = useTripForm(planTrip);
  const [editing, setEditing] = useState(false);
  const formOpen = editing || (!plan && !planning);

  const [chosenRouteId, setChosenRouteId] = useState<string | null>(null);
  const [focused, setFocused] = useState<CheckpointRef | null>(null);
  const [highlighted, setHighlighted] = useState<CheckpointRef | null>(null);

  // The recommended route is shown until the driver picks another one.
  const selectedRoute =
    plan?.routes.find((route) => route.id === chosenRouteId) ??
    plan?.routes.find((route) => route.recommended) ??
    null;
  const selectedRouteId = selectedRoute?.id ?? null;
  // Hundreds of checkpoints take a moment to list; the map and the cards need not wait.
  const listedRoute = useDeferredValue(selectedRoute);

  // The panel scrolls beside the map; on phones the page does, and pulls the panel over it.
  const page = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLElement>(null);
  const editButton = useRef<HTMLButtonElement>(null);
  function scrollToTop() {
    for (const box of [page.current, panel.current]) box?.scrollTo({ top: 0, behavior: "smooth" });
  }

  // The form folds away under the driver's hands: hand the keyboard to what takes its place.
  const folded = trip !== null && !formOpen;
  useEffect(() => {
    if (folded) editButton.current?.focus({ preventScroll: true });
  }, [folded]);

  function planTrip(next: Trip) {
    if (!trip || !sameEnds(trip.request, next.request)) {
      setChosenRouteId(null);
      setFocused(null);
    }
    setEditing(false);
    scrollToTop();
    // The same trip again (after an error, say) has to be asked for explicitly.
    if (JSON.stringify(next.request) === JSON.stringify(trip?.request)) void planQuery.refetch();
    else setTrip(next);
  }

  /** Same trip, same departure, other sampling: the server reuses the routes it found. */
  function resample(intervalMiles: number) {
    form.setIntervalMiles(intervalMiles);
    if (!trip) return;
    const departure = refreshDeparture(trip.request.departure);
    setTrip({ ...trip, request: { ...trip.request, departure, interval_miles: intervalMiles } });
    setFocused(null);
  }

  function selectRoute(routeId: string) {
    setChosenRouteId(routeId);
    setFocused(null);
    setHighlighted(null);
  }

  // Until a trip is planned, the map shows the places in the form.
  const { origin, destination } = trip && (plan || planning) ? trip : form;

  return (
    <div
      ref={page}
      data-scroller
      data-trip={trip !== null}
      // On phones: --map is the height of the map with its time slider, and --overlap how much
      // of the map the panel covers. A trip needs more of the map than an empty form does.
      className="flex h-dvh flex-col overflow-y-auto [--map:60dvh] [--overlap:16dvh] [--panel:min(27rem,50vw)] data-[trip=true]:[--map:max(60dvh,26rem)] data-[trip=true]:[--overlap:1rem] data-[trip=true]:short:[--map:max(60dvh,23.5rem)] beside:relative beside:overflow-hidden beside:[--overlap:0px]!"
    >
      <aside
        ref={panel}
        data-scroller
        data-trip={trip !== null}
        // Beside the map it is a card around the form, and grows to full height for a trip.
        className="relative z-2 -mt-(--overlap) flex grow animate-rise flex-col rounded-t-3xl bg-paper shadow-float transition-[margin] duration-500 ease-glide beside:absolute beside:top-3 beside:left-3 beside:max-h-[calc(100%-1.5rem)] beside:w-[calc(var(--panel)-0.75rem)] beside:overflow-y-auto beside:rounded-3xl beside:[scrollbar-gutter:stable] beside:data-[trip=true]:h-full beside:data-[trip=true]:animate-grow"
      >
        <span aria-hidden className="mx-auto my-2 h-1 w-9 rounded-full bg-ink/15 beside:hidden" />
        {/* On phones the name of the app makes way for the answer. */}
        <header
          className="collapse-box beside:grid-rows-[1fr]! beside:opacity-100!"
          data-open={trip === null}
        >
          <div className="flex items-center gap-3 px-4 pb-3 sm:px-5 beside:pt-4">
            <img src="/favicon.svg" alt="" className="size-9" />
            <div className="text-balance">
              <h1 className="text-[17px] leading-tight font-extrabold">
                Weather-Aware Truck Routing
              </h1>
              <p className="text-[13px] leading-tight text-muted">
                Three routes, compared by weather risk
              </p>
            </div>
          </div>
        </header>

        <div className="grow px-4 pb-4 sm:px-5">
          <Collapse open={starting && formOpen}>
            <p className="mb-3 flex items-center gap-3 rounded-2xl bg-ink px-4 py-3 text-[13px] leading-snug text-white">
              <span aria-hidden className="lane w-10 shrink-0" data-moving />
              {STARTING}
            </p>
          </Collapse>
          <Collapse open={formOpen}>
            {plan && (
              <div className="flex items-center justify-between pb-2">
                <h2 className="text-[15px] font-bold">Edit trip</h2>
                <button
                  type="button"
                  onClick={() => setEditing(false)}
                  aria-label="Close the form"
                  className="grid size-8 place-items-center rounded-full bg-ink/6 transition hover:bg-ink/12 active:scale-92"
                >
                  <X aria-hidden className="size-4" />
                </button>
              </div>
            )}
            <TripForm form={form} busy={planning} />
          </Collapse>
          <Collapse open={!formOpen}>
            {trip && (
              <TripBar
                origin={trip.origin.label}
                destination={trip.destination.label}
                details={`Leaves ${formatClock(trip.request.departure, zone)} with ${formatPounds(trip.request.load_lb)}`}
                busy={planning}
                onEdit={() => setEditing(true)}
                editButton={editButton}
              />
            )}
          </Collapse>

          <p role="status" className="sr-only">
            {starting
              ? STARTING
              : planning
                ? "Finding truck routes and the weather along them"
                : plan && answer(plan)}
          </p>

          {planQuery.isError && !planning && (
            <Notice tone="error">
              {planQuery.error.message}{" "}
              {planQuery.error instanceof ApiError && planQuery.error.mayPass && (
                <button
                  type="button"
                  onClick={() => void planQuery.refetch()}
                  className="font-semibold underline"
                >
                  Try again
                </button>
              )}
            </Notice>
          )}

          {planning && !plan && (
            <div className="mt-4">
              <PlanSkeleton delay={starting ? STARTING : isWaiting(planQuery) ? BUSY : null} />
            </div>
          )}

          {trip && plan && selectedRoute && (
            <div
              className={`transition-opacity duration-300 ${planQuery.isPlaceholderData ? "opacity-50" : ""}`}
            >
              {plan.warnings.map((warning) => (
                <Notice key={warning} tone="warning">
                  {warning}
                </Notice>
              ))}

              <div className="mt-4">
                <RouteSign
                  key={plan.recommended_route} // hangs itself up again when the advice changes
                  plan={plan}
                  destination={trip.destination.label}
                />
              </div>

              <section aria-label="Routes" className="mt-5 space-y-2.5">
                {plan.ranking.map((id, rank) => {
                  const route = plan.routes.find((candidate) => candidate.id === id);
                  return (
                    route && (
                      <div
                        key={id}
                        className="animate-rise"
                        style={{ animationDelay: `${200 + rank * 90}ms` }}
                      >
                        <RouteCard
                          route={route}
                          selected={id === selectedRouteId}
                          onSelect={() => selectRoute(id)}
                        />
                      </div>
                    )
                  );
                })}
              </section>

              {listedRoute && (
                <section aria-label={`Checkpoints of route ${listedRoute.id}`} className="mt-6">
                  <div className="flex items-center justify-between gap-3">
                    <h2 className="font-extrabold">
                      Route {listedRoute.id}{" "}
                      <span className="inline-block text-[13px] font-medium text-muted">
                        {listedRoute.checkpoints.length} checkpoints
                      </span>
                    </h2>
                    <SamplingControl value={trip.request.interval_miles} onChange={resample} />
                  </div>
                  <div className="@container mt-1">
                    <CheckpointTable
                      route={listedRoute}
                      focusedIndex={focused?.routeId === listedRoute.id ? focused.index : null}
                      onHover={setHighlighted}
                      onFocus={(checkpoint) => {
                        setFocused(checkpoint);
                        page.current?.scrollTo({ top: 0, behavior: "smooth" }); // back to the map
                      }}
                    />
                  </div>
                </section>
              )}
            </div>
          )}
        </div>

        <footer className="px-4 pt-2 pb-4 text-xs text-muted sm:px-5">
          Routing by TomTom. Weather by Open-Meteo (CC BY 4.0). Map by OpenFreeMap and OpenStreetMap
          contributors.
        </footer>
      </aside>

      <main className="sticky top-0 z-1 order-first grid h-(--map) shrink-0 grid-cols-1 grid-rows-[minmax(0,1fr)_auto] bg-[#f2f4ee] beside:absolute beside:inset-0 beside:z-0 beside:h-auto beside:grid-cols-[var(--panel)_minmax(0,1fr)]">
        <MapBoundary>
          <Suspense fallback={null}>
            <TripMap
              origin={origin}
              destination={destination}
              request={trip?.request ?? null}
              plan={plan}
              current={planQuery.isSuccess && !planQuery.isPlaceholderData}
              planning={planning}
              selectedRouteId={selectedRouteId}
              highlighted={highlighted}
              focused={focused}
              onSelectRoute={selectRoute}
              onSelectCheckpoint={(checkpoint) => {
                setChosenRouteId(checkpoint.routeId);
                setFocused(checkpoint);
              }}
              onTryExample={form.tryExample}
            />
          </Suspense>
        </MapBoundary>
      </main>
    </div>
  );
}

/** The recommendation in one sentence, for screen readers. */
function answer(plan: Plan): string {
  return `Route ${plan.recommended_route} is recommended. ${plan.reasons.join(". ")}`;
}

function Notice({ tone, children }: { tone: "error" | "warning"; children: ReactNode }) {
  return (
    <div
      role={tone === "error" ? "alert" : undefined}
      className={`mt-4 flex animate-rise gap-2.5 rounded-2xl px-4 py-3 text-sm ${
        tone === "error" ? "bg-closed/10 text-[#7d0b1d]" : "bg-lane/25"
      }`}
    >
      <TriangleAlert aria-hidden className="mt-px size-4 shrink-0" />
      <p>{children}</p>
    </div>
  );
}

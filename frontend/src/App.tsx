import { Suspense, lazy, useEffect, useState } from "react";
import { wakeServer } from "./api/client";
import { usePlan } from "./api/queries";
import type { CheckpointRef, PlanRequest } from "./api/types";
import { CheckpointTable } from "./components/CheckpointTable";
import { MapBoundary } from "./components/MapBoundary";
import { Recommendation, RouteCard } from "./components/Results";
import { TripForm, type TripLabels } from "./components/TripForm";
import { formatClock, formatPounds } from "./lib/format";
import { refreshDeparture } from "./lib/time";

const TripMap = lazy(() => import("./map/TripMap"));

function sameTrip(a: PlanRequest, b: PlanRequest): boolean {
  return (
    a.origin.lat === b.origin.lat &&
    a.origin.lon === b.origin.lon &&
    a.destination.lat === b.destination.lat &&
    a.destination.lon === b.destination.lon
  );
}

export function App() {
  const [request, setRequest] = useState<PlanRequest | null>(null);
  const [labels, setLabels] = useState<TripLabels | null>(null);
  const planQuery = usePlan(request);
  const plan = planQuery.data;

  const [chosenRouteId, setChosenRouteId] = useState<string | null>(null);
  const [focused, setFocused] = useState<CheckpointRef | null>(null);
  const [highlighted, setHighlighted] = useState<CheckpointRef | null>(null);

  useEffect(wakeServer, []);

  // The recommended route is shown until the driver picks another one.
  const selectedRouteId =
    plan && chosenRouteId && plan.routes.some((route) => route.id === chosenRouteId)
      ? chosenRouteId
      : (plan?.recommended_route ?? null);
  const selectedRoute = plan?.routes.find((route) => route.id === selectedRouteId) ?? null;
  const routesInRankOrder = plan
    ? plan.ranking.flatMap((id) => plan.routes.filter((route) => route.id === id))
    : [];

  function handlePlan(next: PlanRequest, nextLabels: TripLabels) {
    if (!request || !sameTrip(request, next)) {
      setChosenRouteId(null);
      setFocused(null);
    }
    setLabels(nextLabels);
    // The same trip again (after an error, say) has to be asked for explicitly.
    if (JSON.stringify(next) === JSON.stringify(request)) void planQuery.refetch();
    else setRequest(next);
  }

  /** Same trip, same departure, other sampling: the server reuses the routes it found. */
  function resample(intervalMiles: number) {
    if (!request) return;
    const departure = refreshDeparture(request.departure);
    setRequest({ ...request, departure, interval_miles: intervalMiles });
    setFocused(null);
  }

  function selectRoute(routeId: string) {
    setChosenRouteId(routeId);
    setFocused(null);
    setHighlighted(null);
  }

  const departureZone = plan?.routes[0]?.checkpoints[0]?.timezone;

  return (
    <div className="flex h-dvh flex-col-reverse bg-slate-50 text-slate-900 lg:flex-row">
      <aside className="flex h-[55dvh] w-full shrink-0 flex-col overflow-y-auto border-slate-200 bg-white lg:h-full lg:w-[440px] lg:border-r">
        <header className="border-b border-slate-100 px-5 pt-5 pb-4">
          <h1 className="text-lg font-semibold tracking-tight">Weather-Aware Truck Routing</h1>
          <p className="mt-0.5 text-sm text-slate-500">
            Three truck routes, the weather at the truck's ETA every few miles, and the safest
            choice.
          </p>
        </header>

        <div className="space-y-5 px-5 py-4">
          <TripForm busy={planQuery.isFetching} onPlan={handlePlan} onResample={resample} />

          {planQuery.isError && (
            <div
              role="alert"
              className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800"
            >
              {planQuery.error.message}{" "}
              <button type="button" onClick={() => void planQuery.refetch()} className="underline">
                Try again
              </button>
            </div>
          )}

          {plan && (
            <div
              className={`space-y-4 transition-opacity ${planQuery.isPlaceholderData ? "opacity-60" : ""}`}
            >
              <p className="text-xs text-slate-500">
                {labels ? `${labels.origin} → ${labels.destination}` : "Your trip"} · leaving{" "}
                {formatClock(plan.departure, departureZone)} · {formatPounds(plan.load_lb)} ·
                weather every {plan.interval_miles} mi
              </p>

              {plan.warnings.map((warning) => (
                <div
                  key={warning}
                  role="status"
                  className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900"
                >
                  {warning}
                </div>
              ))}

              <Recommendation plan={plan} />

              <section aria-label="Routes" className="space-y-2">
                {routesInRankOrder.map((route) => (
                  <RouteCard
                    key={route.id}
                    route={route}
                    selected={route.id === selectedRouteId}
                    onSelect={() => selectRoute(route.id)}
                  />
                ))}
              </section>

              {selectedRoute && (
                <section aria-label={`Route ${selectedRoute.id} checkpoints`}>
                  <h3 className="mb-2 text-sm font-semibold text-slate-800">
                    Route {selectedRoute.id}: {selectedRoute.checkpoints.length} checkpoints
                  </h3>
                  <CheckpointTable
                    route={selectedRoute}
                    focusedIndex={focused?.routeId === selectedRoute.id ? focused.index : null}
                    onHover={setHighlighted}
                    onFocus={setFocused}
                  />
                </section>
              )}
            </div>
          )}
        </div>

        <footer className="mt-auto border-t border-slate-100 px-5 py-3 text-[11px] text-slate-400">
          Routing © TomTom · Weather © Open-Meteo (CC BY 4.0) · Map © OpenFreeMap, OpenStreetMap
          contributors
        </footer>
      </aside>

      <main className="relative min-h-0 flex-1">
        <MapBoundary>
          <Suspense fallback={null}>
            <TripMap
              request={request}
              plan={plan}
              current={planQuery.isSuccess && !planQuery.isPlaceholderData}
              selectedRouteId={selectedRouteId}
              highlighted={highlighted}
              focused={focused}
              onSelectRoute={selectRoute}
              onSelectCheckpoint={(checkpoint) => {
                setChosenRouteId(checkpoint.routeId);
                setFocused(checkpoint);
              }}
            />
          </Suspense>
        </MapBoundary>
        {planQuery.isFetching && (
          <div className="absolute top-3 left-1/2 -translate-x-1/2 rounded-full bg-slate-900/90 px-4 py-1.5 text-sm text-white shadow-lg">
            Finding truck routes and checking the weather at each checkpoint…
          </div>
        )}
        {!plan && !planQuery.isFetching && (
          <div className="pointer-events-none absolute inset-x-0 top-6 mx-auto w-fit rounded-full bg-white/90 px-4 py-1.5 text-sm text-slate-600 shadow">
            Pick an origin and a destination to compare three truck routes.
          </div>
        )}
      </main>
    </div>
  );
}

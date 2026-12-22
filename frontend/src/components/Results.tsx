import type { Plan, RoutePlan } from "../api/types";
import { formatClock, formatDuration, formatMiles } from "../lib/format";
import { RISK_LABEL } from "../lib/risk";
import { LevelBadge, RiskBar } from "./RiskBits";

function via(route: RoutePlan): string {
  return route.via.length ? `via ${route.via.join(" · ")}` : `Route ${route.id}`;
}

/** The recommended route and why it beats each of the others. */
export function Recommendation({ plan }: { plan: Plan }) {
  const best = plan.routes.find((route) => route.id === plan.recommended_route);
  if (!best) return null;
  const closed = best.risk.miles.no_travel > 0;
  return (
    <section
      className={`rounded-xl border p-4 ${closed ? "border-red-200 bg-red-50" : "border-emerald-200 bg-emerald-50"}`}
    >
      <p
        className={`text-xs font-semibold tracking-wide uppercase ${closed ? "text-red-700" : "text-emerald-700"}`}
      >
        {closed ? "Least risky, but not safe to drive now" : "Recommended"}
      </p>
      <h2 className="mt-1 text-lg font-semibold text-slate-900">
        Route {best.id}{" "}
        <span className="font-normal text-slate-600">{best.via.length ? via(best) : ""}</span>
      </h2>
      <p className="text-sm text-slate-600">
        {formatMiles(best.distance_miles)} · {formatDuration(best.duration_s)} ·{" "}
        {best.risk.worst === "low"
          ? "low risk all the way"
          : `worst risk ${RISK_LABEL[best.risk.worst ?? "unknown"]}`}
      </p>
      {plan.reasons.length > 0 && (
        <ul className="mt-2 space-y-0.5 text-sm text-slate-700">
          {plan.reasons.map((reason) => (
            <li key={reason} className="flex gap-1.5">
              <span aria-hidden className="text-slate-400">
                ›
              </span>
              {reason}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

interface RouteCardProps {
  route: RoutePlan;
  selected: boolean;
  onSelect: () => void;
}

export function RouteCard({ route, selected, onSelect }: RouteCardProps) {
  const arrivalZone = route.checkpoints[route.checkpoints.length - 1]?.timezone;
  const { miles, average } = route.risk;
  return (
    <button
      type="button"
      onClick={onSelect}
      aria-pressed={selected}
      className={`w-full rounded-xl border bg-white p-3 text-left transition ${
        selected
          ? "border-slate-900 shadow-md ring-1 ring-slate-900"
          : "border-slate-200 hover:border-slate-300 hover:shadow-sm"
      }`}
    >
      <div className="flex items-center gap-2">
        <span className="grid size-6 shrink-0 place-items-center rounded-full bg-slate-900 text-xs font-bold text-white">
          {route.id}
        </span>
        <span className="min-w-0 flex-1 truncate text-sm font-medium text-slate-800">
          {via(route)}
        </span>
        {route.recommended && (
          <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] font-medium text-emerald-800">
            Recommended
          </span>
        )}
        {route.fastest && (
          <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-700">
            Fastest
          </span>
        )}
      </div>
      <p className="mt-1.5 text-xs text-slate-600">
        {formatMiles(route.distance_miles)} · {formatDuration(route.duration_s)}
        {route.traffic_delay_s >= 60 &&
          ` (incl. ${formatDuration(route.traffic_delay_s)} traffic)`}{" "}
        · arrives {formatClock(route.arrival, arrivalZone)}
      </p>
      <div className="mt-2">
        <RiskBar risk={route.risk} />
      </div>
      <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600">
        <LevelBadge level={route.risk.worst ?? "unknown"} />
        {miles.no_travel > 0 && <span>{formatMiles(miles.no_travel)} No Travel</span>}
        <span>{formatMiles(miles.severe)} severe</span>
        <span>{formatMiles(miles.high)} high</span>
        {average !== null && (
          <span title="Average over the route's miles: 0 is Low, 4 is No Travel">
            avg risk {average.toFixed(2)}
          </span>
        )}
      </div>
    </button>
  );
}

import type { Plan, RoutePlan } from "../api/types";
import { formatClock, formatDuration, formatMiles } from "../lib/format";
import { RISK_LABEL } from "../lib/risk";
import { RoadShields } from "./RoadShield";

/** The recommended route, on a highway guide sign, and why it beats each of the others. */
export function RouteSign({ plan, destination }: { plan: Plan; destination: string }) {
  const best = plan.routes.find((route) => route.id === plan.recommended_route);
  if (!best) return null;
  const closed = best.risk.miles.no_travel > 0;
  const arrivalZone = best.checkpoints[best.checkpoints.length - 1]?.timezone;

  return (
    <section aria-label="Recommendation" className="road-sign" data-closed={closed}>
      <p className="road-sign-plaque">Route {best.id}</p>
      <div className="road-sign-face">
        <h2 className="text-sm font-semibold">
          {closed ? "Least risky, but not safe to drive now" : "Recommended"}
        </h2>
        <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1.5">
          <RoadShields roads={best.via} />
          <p className="text-2xl leading-none font-extrabold">{destination.split(",")[0]}</p>
        </div>
        <dl className="mt-3.5 flex flex-wrap gap-x-6 gap-y-2">
          <Fact name="Driving" value={formatDuration(best.duration_s)} />
          <Fact name="Distance" value={formatMiles(best.distance_miles)} />
          <Fact name="Arrives" value={formatClock(best.arrival, arrivalZone)} />
        </dl>
        <ul className="mt-3 space-y-0.5 border-t border-white/30 pt-2.5 text-[13px] leading-snug">
          <li>{worstWeather(best)}</li>
          {plan.reasons.map((reason) => (
            <li key={reason}>{reason}</li>
          ))}
        </ul>
      </div>
    </section>
  );
}

function worstWeather({ risk }: RoutePlan): string {
  if (!risk.worst) return "The forecast does not reach this trip";
  if (risk.worst !== "low") {
    return `Worst weather: ${RISK_LABEL[risk.worst]} for ${formatMiles(risk.miles[risk.worst])}`;
  }
  return risk.unknown_miles ? "Low risk as far as the forecast reaches" : "Low risk all the way";
}

function Fact({ name, value }: { name: string; value: string }) {
  return (
    <div>
      <dt className="text-xs text-white/85">{name}</dt>
      <dd className="text-lg leading-tight font-bold whitespace-nowrap">{value}</dd>
    </div>
  );
}

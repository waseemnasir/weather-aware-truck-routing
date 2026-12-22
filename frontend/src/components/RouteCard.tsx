import type { RoutePlan } from "../api/types";
import { formatClock, formatDuration, formatMiles } from "../lib/format";
import { RISK_LABEL, RISK_LEVELS } from "../lib/risk";
import { RiskDot, RiskStrip } from "./RiskBits";
import { RoadShields } from "./RoadShield";

const MENTION_TRAFFIC_S = 5 * 60;

interface RouteCardProps {
  route: RoutePlan;
  selected: boolean;
  onSelect: () => void;
}

/** One of the three routes: its roads, time, and the weather risk along its miles. */
export function RouteCard({ route, selected, onSelect }: RouteCardProps) {
  const arrivalZone = route.checkpoints[route.checkpoints.length - 1]?.timezone;
  const { miles, average, unknown_miles } = route.risk;
  // The worst first: that is what decides between routes.
  const risky = RISK_LEVELS.filter((level) => level !== "low" && miles[level] > 0).reverse();
  return (
    <button
      type="button"
      onClick={onSelect}
      aria-pressed={selected}
      className="w-full rounded-2xl bg-white p-3.5 text-left ring-1 ring-line transition duration-300 ease-glide hover:shadow-card active:scale-[0.99] aria-pressed:shadow-card aria-pressed:ring-2 aria-pressed:ring-ink"
    >
      <span className="flex items-center gap-2.5">
        <span
          className={`grid size-7 shrink-0 place-items-center rounded-lg text-[15px] font-extrabold transition-colors duration-300 ${selected ? "bg-ink text-white" : "bg-ink/8"}`}
        >
          {route.id}
        </span>
        <RoadShields roads={route.via} />
        <span className="ml-auto text-lg leading-none font-bold whitespace-nowrap">
          {formatDuration(route.duration_s)}
        </span>
      </span>
      <span className="mt-1.5 flex items-baseline justify-between gap-2 text-[13px] text-muted">
        <span>
          {formatMiles(route.distance_miles)}, arrives {formatClock(route.arrival, arrivalZone)}
          {route.traffic_delay_s >= MENTION_TRAFFIC_S &&
            `, with ${formatDuration(route.traffic_delay_s)} of traffic`}
        </span>
        {(route.recommended || route.fastest) && (
          <span className="font-semibold whitespace-nowrap text-ink">
            {!route.recommended ? "Fastest" : miles.no_travel > 0 ? "Least risky" : "Recommended"}
          </span>
        )}
      </span>
      <span className="mt-2.5 block">
        <RiskStrip route={route} />
      </span>
      <span className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[13px]">
        {risky.map((level) => (
          <span key={level} className="flex items-center gap-1.5">
            <RiskDot level={level} />
            {formatMiles(miles[level])} {RISK_LABEL[level]}
          </span>
        ))}
        {risky.length === 0 && unknown_miles === 0 && (
          <span className="flex items-center gap-1.5">
            <RiskDot level="low" />
            Low risk all the way
          </span>
        )}
        {unknown_miles > 0 && (
          <span className="flex items-center gap-1.5">
            <RiskDot level="unknown" />
            {formatMiles(unknown_miles)} without a forecast
          </span>
        )}
        {average !== null && (
          <span
            className="ml-auto text-muted"
            title="Average over the route's miles: 0 is Low, 4 is No Travel"
          >
            average risk {average.toFixed(2)}
          </span>
        )}
      </span>
    </button>
  );
}

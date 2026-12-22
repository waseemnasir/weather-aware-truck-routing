import { DateTime } from "luxon";
import { memo, useEffect, useRef } from "react";
import type { CheckpointRef, RoutePlan } from "../api/types";
import { formatClock } from "../lib/format";
import { zoneAbbreviation } from "../lib/time";
import { LevelBadge } from "./RiskBits";

interface CheckpointTableProps {
  route: RoutePlan;
  focusedIndex: number | null;
  onHover: (checkpoint: CheckpointRef | null) => void;
  onFocus: (checkpoint: CheckpointRef) => void;
}

/**
 * Every checkpoint of the selected route: where, when, the weather then, and the risk.
 * Memoized, so hovering a row highlights it on the map without redrawing hundreds of rows.
 */
export const CheckpointTable = memo(function CheckpointTable({
  route,
  focusedIndex,
  onHover,
  onFocus,
}: CheckpointTableProps) {
  const rows = useRef(new Map<number, HTMLTableRowElement>());

  useEffect(() => {
    if (focusedIndex !== null) {
      rows.current.get(focusedIndex)?.scrollIntoView({ block: "nearest", behavior: "smooth" });
    }
  }, [focusedIndex]);

  // Most trips stay in one time zone: then name it once, in the header.
  const zones = new Set(route.checkpoints.map((checkpoint) => checkpoint.timezone ?? "UTC"));
  const first = route.checkpoints[0];
  const sharedZone = zones.size === 1 && first ? (first.timezone ?? "UTC") : null;
  const etaHeader =
    sharedZone && first
      ? `ETA (${zoneAbbreviation(sharedZone, DateTime.fromISO(first.eta))})`
      : "ETA (local)";
  const cell = "px-1 py-1.5 sm:px-1.5";

  return (
    <div
      className="max-h-[26rem] overflow-auto rounded-lg border border-slate-200"
      onMouseLeave={() => onHover(null)}
    >
      <table className="w-full text-xs tabular-nums">
        <thead className="sticky top-0 z-10 bg-slate-50 text-left text-slate-500">
          <tr>
            <th className={`${cell} font-medium`}>Mile</th>
            <th className={`${cell} font-medium`}>{etaHeader}</th>
            <th className={`${cell} font-medium`} title="Sustained wind in mph (gusts)">
              Wind
            </th>
            <th className={`${cell} font-medium`} title="Rain, inches per hour">
              Rain
            </th>
            <th className={`${cell} font-medium`} title="Snow, inches per hour">
              Snow
            </th>
            <th className={`${cell} font-medium`}>Risk</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {route.checkpoints.map((checkpoint) => {
            const weather = checkpoint.weather;
            const ref = { routeId: route.id, index: checkpoint.index };
            return (
              <tr
                key={checkpoint.index}
                ref={(row) => {
                  if (row) rows.current.set(checkpoint.index, row);
                  else rows.current.delete(checkpoint.index);
                }}
                tabIndex={0}
                onMouseEnter={() => onHover(ref)}
                onClick={() => onFocus(ref)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault();
                    onFocus(ref);
                  }
                }}
                title={checkpoint.risk?.reasons.join("\n") || undefined}
                className={`cursor-pointer outline-none focus-visible:bg-sky-50 ${
                  checkpoint.index === focusedIndex ? "bg-sky-50" : "hover:bg-slate-50"
                }`}
              >
                <td className={`${cell} text-slate-500`}>{Math.round(checkpoint.mile)}</td>
                <td className={`${cell} whitespace-nowrap text-slate-700`}>
                  {formatClock(checkpoint.eta, checkpoint.timezone, { withZone: !sharedZone })}
                </td>
                <td className={`${cell} whitespace-nowrap text-slate-700`}>
                  {weather ? (
                    <>
                      {Math.round(weather.wind_mph)}
                      {weather.gust_mph !== null && (
                        <span className="text-slate-400"> ({Math.round(weather.gust_mph)})</span>
                      )}
                    </>
                  ) : (
                    "–"
                  )}
                </td>
                <td className={`${cell} text-slate-700`}>
                  {weather ? weather.rain_in_hr.toFixed(2) : "–"}
                </td>
                <td className={`${cell} text-slate-700`}>
                  {weather ? weather.snow_in_hr.toFixed(2) : "–"}
                </td>
                <td className={cell}>
                  <LevelBadge level={checkpoint.risk?.level ?? "unknown"} />
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
});

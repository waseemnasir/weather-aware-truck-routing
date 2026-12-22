import { memo, useEffect, useRef, type CSSProperties, type KeyboardEvent } from "react";
import type { Checkpoint, CheckpointRef, RoutePlan } from "../api/types";
import { formatClock } from "../lib/format";
import { RISK_COLOR } from "../lib/risk";
import { LevelBadge } from "./RiskBits";

interface CheckpointTableProps {
  route: RoutePlan;
  focusedIndex: number | null;
  onHover: (checkpoint: CheckpointRef | null) => void;
  onFocus: (checkpoint: CheckpointRef) => void;
}

/**
 * Every checkpoint of the selected route along a road in its risk colours: where, when,
 * the weather then, and the risk.
 *
 * A long trip has hundreds of rows, so the browser skips those out of sight (see
 * .checkpoint-row in index.css). That needs rows that are laid out as CSS grids instead of
 * table rows, so the roles have to say what they are. For the keyboard the whole list is
 * one stop: the arrow keys go from row to row, and Enter picks one.
 */
export const CheckpointTable = memo(function CheckpointTable({
  route,
  focusedIndex,
  onHover,
  onFocus,
}: CheckpointTableProps) {
  const rows = useRef(new Map<number, HTMLTableRowElement>());

  useEffect(() => {
    const row = focusedIndex === null ? null : rows.current.get(focusedIndex);
    const panel = row?.closest("[data-scroller]");
    // On phones the whole page scrolls, and would take the driver away from the map.
    if (!row || !panel || panel.scrollHeight <= panel.clientHeight) return;
    row.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [focusedIndex]);

  return (
    <table
      role="grid"
      aria-label="Checkpoints"
      className="block tabular-nums"
      onMouseLeave={() => onHover(null)}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) onHover(null);
      }}
    >
      <thead role="rowgroup" className="sticky top-0 z-1 block bg-paper">
        <tr role="row" className="checkpoint-columns py-2 text-xs leading-tight text-muted">
          <th role="columnheader" scope="col">
            <span className="sr-only">Road</span>
          </th>
          <Heading name="Mile" detail="Local time" />
          <Heading name="Wind" detail="mph" title="Sustained wind, and gusts in brackets" />
          <Heading name="Rain" detail="in/hr" />
          <Heading name="Snow" detail="in/hr" />
          <Heading name="Risk" />
        </tr>
      </thead>
      <tbody role="rowgroup" className="block text-[13px]">
        {route.checkpoints.map((checkpoint) => {
          const { index } = checkpoint;
          const ref = { routeId: route.id, index };
          return (
            <tr
              key={index}
              ref={(row) => {
                if (row) rows.current.set(index, row);
                else rows.current.delete(index);
              }}
              role="row"
              tabIndex={index === (focusedIndex ?? 0) ? 0 : -1}
              aria-selected={index === focusedIndex}
              onMouseEnter={() => onHover(ref)}
              onFocus={() => onHover(ref)}
              onClick={() => onFocus(ref)}
              onKeyDown={(event) => {
                const next = rowAfter(event);
                if (!next && event.key !== "Enter" && event.key !== " ") return;
                event.preventDefault();
                if (next) next.focus();
                else onFocus(ref);
              }}
              title={checkpoint.risk?.reasons.join("\n") || undefined}
              className="checkpoint-row checkpoint-columns"
              style={{ "--risk": RISK_COLOR[levelOf(checkpoint)] } as CSSProperties}
            >
              <Cells checkpoint={checkpoint} />
            </tr>
          );
        })}
      </tbody>
    </table>
  );
});

const levelOf = ({ risk }: Checkpoint) => risk?.level ?? "unknown";

/** The row that an arrow key, Home or End leads to; the end rows lead to themselves. */
function rowAfter({ key, currentTarget: row }: KeyboardEvent<HTMLElement>): HTMLElement | null {
  const rows = row.parentElement!.children;
  if (key === "ArrowDown") return (row.nextElementSibling ?? row) as HTMLElement;
  if (key === "ArrowUp") return (row.previousElementSibling ?? row) as HTMLElement;
  if (key === "Home") return rows[0] as HTMLElement;
  if (key === "End") return rows[rows.length - 1] as HTMLElement;
  return null;
}

/** Memoized, so picking one row does not write out hundreds of others again. */
const Cells = memo(function Cells({ checkpoint }: { checkpoint: Checkpoint }) {
  const { mile, eta, timezone, weather } = checkpoint;
  return (
    <>
      <td role="gridcell" className="checkpoint-road" />
      <td role="gridcell">
        <span className="block leading-tight font-semibold">{Math.round(mile)} mi</span>
        <span className="block text-[11px] leading-tight text-muted @min-[22rem]:text-xs">
          {formatClock(eta, timezone)}
        </span>
      </td>
      <td role="gridcell" className="whitespace-nowrap">
        {weather ? Math.round(weather.wind_mph) : "–"}
        {weather && weather.gust_mph !== null && (
          <span className="text-muted"> ({Math.round(weather.gust_mph)})</span>
        )}
      </td>
      <Falling amount={weather?.rain_in_hr} />
      <Falling amount={weather?.snow_in_hr} />
      <td role="gridcell">
        <LevelBadge level={levelOf(checkpoint)} />
      </td>
    </>
  );
});

/** Rain or snow; a dry hour steps back, so the wet ones stand out. */
function Falling({ amount }: { amount: number | undefined }) {
  return (
    <td role="gridcell" className={amount ? "" : "text-muted"}>
      {amount === undefined ? "–" : amount.toFixed(2)}
    </td>
  );
}

interface HeadingProps {
  name: string;
  detail?: string;
  title?: string;
}

function Heading({ name, detail, title }: HeadingProps) {
  return (
    <th role="columnheader" scope="col" title={title} className="text-left font-medium">
      <span className="block font-semibold text-ink">{name}</span>
      {detail}
    </th>
  );
}

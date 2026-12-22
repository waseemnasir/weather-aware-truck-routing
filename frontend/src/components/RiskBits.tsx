/** Small shared pieces that show risk: a dot, a level badge, a strip by mile, the legend. */

import { useMemo } from "react";
import type { RoutePlan } from "../api/types";
import { RISK_COLOR, RISK_INK, RISK_LABEL, RISK_LEVELS, type SegmentLevel } from "../lib/risk";
import { riskStretches } from "../lib/stretches";

export function RiskDot({ level }: { level: SegmentLevel }) {
  return (
    <span
      aria-hidden
      className="size-2.5 shrink-0 rounded-full"
      style={{ backgroundColor: RISK_COLOR[level] }}
    />
  );
}

export function LevelBadge({ level }: { level: SegmentLevel }) {
  return (
    <span
      className="inline-block rounded-full px-2 py-0.5 text-xs font-semibold whitespace-nowrap"
      style={{ color: RISK_INK[level], backgroundColor: `${RISK_COLOR[level]}24` }}
    >
      {RISK_LABEL[level]}
    </span>
  );
}

/** The route from origin to destination, in the colour of the risk at every mile. */
export function RiskStrip({ route }: { route: RoutePlan }) {
  const stretches = useMemo(() => riskStretches(route), [route]);
  const describe = (level: SegmentLevel, from: number, to: number) =>
    `${RISK_LABEL[level]}, mile ${Math.round(from)} to ${Math.round(to)}`;
  return (
    <div
      role="img"
      aria-label={`Risk by mile: ${stretches.map((s) => describe(s.level, s.fromMile, s.toMile)).join("; ")}`}
      className="flex h-2 w-full animate-reveal gap-0.5"
    >
      {stretches.map(({ level, fromMile, toMile }) => (
        <span
          key={fromMile}
          title={describe(level, fromMile, toMile)}
          className="min-w-0.5 basis-0 first:rounded-l-full last:rounded-r-full"
          style={{ flexGrow: toMile - fromMile, backgroundColor: RISK_COLOR[level] }}
        />
      ))}
    </div>
  );
}

/** What the colours of the routes, checkpoints and heatmap mean. */
export function RiskLegend() {
  return (
    <ul aria-label="Risk colours" className="flex flex-wrap items-center gap-x-3 text-xs">
      {RISK_LEVELS.map((level) => (
        <li key={level} className="flex items-center gap-1.5">
          <RiskDot level={level} />
          {RISK_LABEL[level]}
        </li>
      ))}
    </ul>
  );
}

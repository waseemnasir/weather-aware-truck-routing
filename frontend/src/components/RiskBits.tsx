/** Small shared pieces that show risk: a level badge, a miles-by-level bar, the legend. */

import type { RoutePlan } from "../api/types";
import { RISK_COLOR, RISK_LABEL, RISK_LEVELS, type SegmentLevel } from "../lib/risk";

export function LevelBadge({ level }: { level: SegmentLevel }) {
  return (
    <span
      className="inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[11px] font-medium whitespace-nowrap"
      style={{ color: RISK_COLOR[level], backgroundColor: `${RISK_COLOR[level]}1a` }}
    >
      <span
        aria-hidden
        className="size-1.5 rounded-full"
        style={{ backgroundColor: RISK_COLOR[level] }}
      />
      {RISK_LABEL[level]}
    </span>
  );
}

/** One bar for a route, split by how many miles fall in each risk level. */
export function RiskBar({ risk }: { risk: RoutePlan["risk"] }) {
  const parts = [
    ...RISK_LEVELS.map((level) => ({ level: level as SegmentLevel, miles: risk.miles[level] })),
    { level: "unknown" as SegmentLevel, miles: risk.unknown_miles },
  ].filter((part) => part.miles > 0);
  const total = parts.reduce((sum, part) => sum + part.miles, 0) || 1;
  const description = parts
    .map((part) => `${RISK_LABEL[part.level]} ${Math.round(part.miles)} mi`)
    .join(", ");
  return (
    <div
      role="img"
      aria-label={`Miles by risk: ${description}`}
      title={description}
      className="flex h-2 w-full overflow-hidden rounded-full bg-slate-100"
    >
      {parts.map((part) => (
        <span
          key={part.level}
          style={{
            width: `${(part.miles / total) * 100}%`,
            backgroundColor: RISK_COLOR[part.level],
          }}
        />
      ))}
    </div>
  );
}

/** What the colours of the routes, checkpoints and heatmap mean. */
export function RiskLegend() {
  return (
    <ul aria-label="Risk colours" className="hidden flex-wrap items-center gap-x-3 sm:flex">
      {RISK_LEVELS.map((level) => (
        <li key={level} className="flex items-center gap-1.5">
          <span className="h-2 w-4 rounded-full" style={{ backgroundColor: RISK_COLOR[level] }} />
          {RISK_LABEL[level]}
        </li>
      ))}
    </ul>
  );
}

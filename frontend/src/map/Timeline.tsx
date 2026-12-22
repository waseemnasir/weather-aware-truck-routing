import { memo, useMemo, useState, type CSSProperties, type PointerEvent } from "react";
import type { RoutePlan } from "../api/types";
import { RISK_COLOR, RISK_LABEL, RISK_LEVELS } from "../lib/risk";
import { riskStretches } from "../lib/stretches";

export const LAST_HOUR = 48;
const HOUR_MS = 3_600_000;
const TICKS = [0, 12, 24, 36, 48];
const THUMB_PX = 36; // as wide as the thumb in index.css, whose centre marks the time

const percent = (hours: number) => `${(hours / LAST_HOUR) * 100}%`;
const riskyShare = (levels: number[]) => levels.slice(1).reduce((sum, share) => sum + share, 0);

interface TimelineProps {
  route: RoutePlan;
  /** The departure, in ms since 1970: hour 0. */
  start: number;
  hour: number;
  onChange: (hour: number) => void;
  /** shares[hour][level] of the corridor; null while the forecast loads. */
  shares: number[][] | null;
  clockAt: (hour: number) => string;
  /** The chosen time in words, for screen readers. */
  spoken: string;
}

/**
 * The 48-hour slider. Its track shows the risk the truck meets on its way, and the
 * columns above it how much of the whole corridor is at Moderate risk or worse.
 */
export function Timeline(props: TimelineProps) {
  const { route, start, hour, onChange, shares, clockAt, spoken } = props;
  const [pointed, setPointed] = useState<number | null>(null);

  function onPointerMove(event: PointerEvent<HTMLDivElement>) {
    if (event.pointerType !== "mouse") return;
    const box = event.currentTarget.getBoundingClientRect();
    const share = (event.clientX - box.left - THUMB_PX / 2) / (box.width - THUMB_PX);
    setPointed(Math.min(LAST_HOUR, Math.max(0, share * LAST_HOUR)));
  }

  return (
    <div
      className="relative min-w-0 flex-1"
      onPointerMove={onPointerMove}
      onPointerLeave={() => setPointed(null)}
      style={{ "--thumb": `${THUMB_PX}px` } as CSSProperties}
    >
      <div className="relative mx-[calc(var(--thumb)/2)]">
        <HourColumns shares={shares} />
        {pointed !== null && shares && (
          <HourTip hour={pointed} levels={shares[Math.min(47, Math.floor(pointed))]!}>
            {clockAt(pointed)}
          </HourTip>
        )}
      </div>
      <div className="relative h-7">
        <Track route={route} start={start} />
        <input
          type="range"
          min={0}
          max={LAST_HOUR}
          step={0.25}
          value={hour}
          disabled={!shares}
          onChange={(event) => onChange(Number(event.target.value))}
          aria-label="Time of the forecast"
          aria-valuetext={spoken}
          className="time-slider absolute inset-0 size-full"
        />
      </div>
      <div
        aria-hidden
        className="mx-[calc(var(--thumb)/2)] flex h-4 justify-between text-[11px] text-muted tabular-nums"
      >
        {TICKS.map((tick) => (
          <span key={tick} className="flex w-0 justify-center whitespace-nowrap">
            {tick ? `+${tick} h` : "Leave"}
          </span>
        ))}
      </div>
    </div>
  );
}

const CALM_HOURS = Array.from({ length: LAST_HOUR }, () => RISK_LEVELS.map(() => 0));

const HourColumns = memo(function HourColumns({ shares }: { shares: number[][] | null }) {
  const hours = shares ?? CALM_HOURS;
  // A quarter of the corridor fills the height, unless some hour is worse than that.
  const tallest = Math.max(0.25, ...hours.map(riskyShare));
  return (
    <div
      aria-hidden
      className="flex h-8 items-end border-b border-line short:@max-[36rem]:h-6 [@media(max-height:26rem)]:hidden"
    >
      {hours.map((levels, hour) => (
        <div
          key={hour}
          className="mx-px flex h-(--height) flex-1 flex-col-reverse overflow-hidden rounded-t-[3px] transition-[height] duration-600 ease-glide"
          style={
            {
              "--height": `${(riskyShare(levels) / tallest) * 100}%`,
              transitionDelay: `${hour * 6}ms`,
            } as CSSProperties
          }
        >
          {levels.map((share, level) =>
            level === 0 ? null : (
              <span
                key={level}
                // In percent: growing by less than 1 in total would leave a gap.
                style={{ flexGrow: share * 100, backgroundColor: RISK_COLOR[RISK_LEVELS[level]!] }}
              />
            ),
          )}
        </div>
      ))}
    </div>
  );
});

const Track = memo(function Track({ route, start }: { route: RoutePlan; start: number }) {
  const stretches = useMemo(() => riskStretches(route), [route]);
  const hoursTo = (time: number) => (time - start) / HOUR_MS;
  return (
    <div className="absolute inset-x-[calc(var(--thumb)/2)] inset-y-0 my-auto h-2.5 overflow-hidden rounded-full bg-ink/10">
      <div key={route.id} className="absolute inset-0 animate-reveal">
        {stretches.map(({ level, fromTime, toTime }) => (
          <span
            key={fromTime}
            className="absolute inset-y-0"
            style={{
              left: percent(hoursTo(fromTime)),
              width: percent(hoursTo(toTime) - hoursTo(fromTime)),
              backgroundColor: RISK_COLOR[level],
            }}
          />
        ))}
      </div>
    </div>
  );
});

interface HourTipProps {
  hour: number;
  levels: number[];
  children: string;
}

/** What the columns say about the hour under the mouse. */
function HourTip({ hour, levels, children }: HourTipProps) {
  const risky = RISK_LEVELS.flatMap((level, i) =>
    i > 0 && levels[i]! >= 0.005 ? [{ level, share: levels[i]! }] : [],
  );
  return (
    <div
      className="pointer-events-none absolute bottom-full z-1 mb-1.5 w-max rounded-lg bg-ink px-3 py-2 text-xs text-white shadow-float"
      // At the ends of the slider the tip leans inwards instead of sticking out.
      style={{ left: percent(hour), transform: `translateX(-${percent(hour)})` }}
    >
      <p className="font-semibold">{children}</p>
      {risky.length === 0 ? (
        <p className="text-white/75">Low risk along the whole corridor</p>
      ) : (
        <ul>
          {risky.map(({ level, share }) => (
            <li key={level} className="flex items-center gap-1.5">
              <span
                className="size-2 rounded-full ring-1 ring-white/70"
                style={{ backgroundColor: RISK_COLOR[level] }}
              />
              {RISK_LABEL[level]} in {Math.max(1, Math.round(share * 100))}% of the corridor
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

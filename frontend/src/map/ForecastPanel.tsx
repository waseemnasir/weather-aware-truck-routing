import { Pause, Play } from "lucide-react";
import { Marker, type Map as MapLibreMap } from "maplibre-gl";
import { useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import { isWaiting, useHeatmap } from "../api/queries";
import type { Checkpoint, HeatmapMetric, PlanRequest, RoutePlan } from "../api/types";
import { RiskDot, RiskLegend } from "../components/RiskBits";
import { SegmentedControl } from "../components/SegmentedControl";
import { useZoom } from "../hooks/useZoom";
import { formatClock, formatCount, formatDuration } from "../lib/format";
import { kmPerPixel } from "../lib/geo";
import { animate } from "../lib/motion";
import { truckProgress } from "../lib/progress";
import { RISK_COLOR, RISK_LABEL, type SegmentLevel } from "../lib/risk";
import { LAST_HOUR, Timeline } from "./Timeline";
import {
  HeatmapPainter,
  addHeatmapLayer,
  removeHeatmapLayer,
  setHeatmapVisible,
  showFrame,
} from "./heatmapLayer";
import { truckElement } from "./markers";

const HOUR_MS = 3_600_000;
const PLAY_HOURS_PER_SECOND = 2;
const GLIDE_MS = 700;
const BLEND_MS = 450;
const TRUCK_PX = 43; // its length on a large map, see .truck in index.css

const LAYERS: { value: HeatmapMetric | "off"; label: string }[] = [
  { value: "overall", label: "All" },
  { value: "wind", label: "Wind" },
  { value: "rain", label: "Rain" },
  { value: "snow", label: "Snow" },
  { value: "off", label: "Off" },
];

interface ForecastPanelProps {
  map: MapLibreMap;
  request: PlanRequest;
  /** False while a new plan loads: the server then has no routes to reuse yet. */
  ready: boolean;
  route: RoutePlan;
  departure: string;
  /** A moment to glide to: the ETA of the checkpoint the driver picked. */
  moment: string | null;
}

/** The weather heatmap and its time slider, with the truck where it will be at that hour. */
export function ForecastPanel({
  map,
  request,
  ready,
  route,
  departure,
  moment,
}: ForecastPanelProps) {
  const forecast = useHeatmap(request, ready);
  const start = Date.parse(forecast.data?.data.departure ?? departure);

  const [hour, setHour] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [metric, setMetric] = useState<HeatmapMetric>("overall");
  const [visible, setVisible] = useState(true);
  const [blend, setBlend] = useState({ from: metric, share: 1 });
  const stopBlend = useRef(() => {});

  function chooseLayer(layer: HeatmapMetric | "off") {
    setVisible(layer !== "off");
    if (layer === "off" || layer === metric) return;
    setMetric(layer);
    stopBlend.current();
    stopBlend.current = animate(BLEND_MS, (share) => setBlend({ from: metric, share }));
  }

  // The slider glides to a checkpoint's ETA, and the weather and the truck go with it.
  const stopGlide = useRef(() => {});
  const glideTo = useEffectEvent((time: number) => {
    const from = hour;
    const to = Math.min(LAST_HOUR, Math.max(0, (time - start) / HOUR_MS));
    setPlaying(false);
    stopGlide.current = animate(GLIDE_MS, (share) => setHour(from + (to - from) * share));
  });
  useEffect(() => {
    if (!moment) return;
    glideTo(Date.parse(moment));
    return () => stopGlide.current();
  }, [moment]);

  const painter = useMemo(
    () => (forecast.data ? new HeatmapPainter(forecast.data) : null),
    [forecast.data],
  );
  const shares = useMemo(() => painter?.levelShares(metric) ?? null, [painter, metric]);
  const shown = useRef(false);
  useEffect(() => {
    if (!painter) return;
    addHeatmapLayer(map, painter, shown.current ? 1 : 0);
    shown.current = true;
    return () => removeHeatmapLayer(map);
  }, [map, painter]);
  useEffect(() => {
    if (painter && visible) showFrame(map, painter, { metric, hour, smooth: playing, blend });
  }, [map, painter, visible, metric, hour, playing, blend]);
  useEffect(() => {
    if (painter) setHeatmapVisible(map, visible);
  }, [map, painter, visible]);

  useEffect(() => {
    if (!playing) return;
    let last = performance.now();
    let frame = requestAnimationFrame(function advance(now) {
      const step = ((now - last) / 1000) * PLAY_HOURS_PER_SECOND;
      last = now;
      setHour((current) => (current + step > LAST_HOUR ? 0 : current + step));
      frame = requestAnimationFrame(advance);
    });
    return () => cancelAnimationFrame(frame);
  }, [playing]);

  const progress = useMemo(() => truckProgress(route), [route]);
  const truckKm = TRUCK_PX * kmPerPixel(useZoom(map), route.checkpoints[0]!.lat);
  const truck = progress?.(start + hour * HOUR_MS, truckKm) ?? null;
  const level: SegmentLevel | null = truck?.checkpoint
    ? (truck.checkpoint.risk?.level ?? "unknown")
    : null;
  const marker = useMemo(
    () =>
      new Marker({
        element: truckElement(),
        rotationAlignment: "map",
        subpixelPositioning: true, // or it would hop from pixel to pixel while playing
      }),
    [],
  );
  const [lon, lat, heading] = truck ? [...truck.position, truck.heading] : [];
  useEffect(() => {
    if (lon === undefined || lat === undefined || heading === undefined) return;
    marker.setLngLat([lon, lat]).setRotation(heading);
    // Only once: to add it again, MapLibre takes it off the map, and its animation starts over.
    if (!marker.getElement().isConnected) marker.addTo(map);
  }, [map, marker, lon, lat, heading]);
  useEffect(() => {
    marker.getElement().style.setProperty("--risk", level ? RISK_COLOR[level] : "transparent");
  }, [marker, level]);
  const arrived = truck !== null && !truck.checkpoint;
  useEffect(() => {
    marker.getElement().setAttribute("data-arrived", String(arrived));
  }, [marker, arrived]);
  useEffect(() => () => void marker.remove(), [marker]);

  const zone = route.checkpoints[0]?.timezone;
  const quarterHour = Math.round(hour * 4) / 4;
  const clockAt = (hours: number) =>
    formatClock(new Date(start + Math.round(hours * 4) * (HOUR_MS / 4)).toISOString(), zone);
  const elapsed = quarterHour
    ? `${formatDuration(quarterHour * 3600)} after departure`
    : "Departure";

  return (
    <section
      aria-label="48-hour weather forecast"
      className="@container z-1 col-start-1 row-start-2 animate-rise bg-white px-4 pt-3 pb-7 shadow-float beside:col-start-2 beside:mx-3 beside:mb-3 beside:rounded-3xl beside:px-5 beside:pb-3.5"
    >
      {/* In a narrow panel the weather takes the whole second row. */}
      <div className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3 text-[13px] leading-tight whitespace-nowrap text-muted tabular-nums">
        <p className="text-[17px] font-bold text-ink">{clockAt(hour)}</p>
        <p className="truncate text-right first-letter:uppercase">
          {truck?.checkpoint && (
            <>
              <span className="@max-[22rem]:hidden">Truck at </span>
              mile {formatCount(truck.mile)} of {formatCount(route.distance_miles)}
            </>
          )}
          {arrived && `Route ${route.id}`}
        </p>
        <p className="@max-[22rem]:hidden">{elapsed}</p>
        <p className="flex items-center justify-end gap-1.5 text-sm font-semibold text-ink @max-[22rem]:col-span-2 @max-[22rem]:justify-start">
          {level && <RiskDot level={level} />}
          <span className="truncate">
            {truck?.checkpoint ? weatherAt(truck.checkpoint) : arrived && "Truck arrived"}
          </span>
        </p>
      </div>

      <div className="mt-1 flex items-end gap-2">
        <PlayButton
          playing={playing}
          disabled={!painter}
          onClick={() => {
            stopGlide.current();
            setPlaying(!playing);
          }}
        />
        <Timeline
          route={route}
          start={start}
          hour={hour}
          onChange={(next) => {
            stopGlide.current();
            setPlaying(false);
            setHour(next);
          }}
          shares={shares}
          clockAt={clockAt}
          spoken={`${clockAt(hour)}, ${elapsed}`}
        />
      </div>

      <div className="mt-2 flex flex-wrap items-center justify-between gap-x-5 gap-y-2">
        <SegmentedControl
          label="Weather on the map"
          options={LAYERS}
          value={visible ? metric : "off"}
          onChange={chooseLayer}
        />
        {forecast.isError ? (
          <p role="alert" className="text-[13px] text-red-800">
            {forecast.error.message}{" "}
            <button type="button" onClick={() => void forecast.refetch()} className="underline">
              Try again
            </button>
          </p>
        ) : forecast.data ? (
          // Where it would cost the map a line of its height, the routes below explain the colours.
          <div className="short:@max-[36rem]:hidden">
            <RiskLegend />
          </div>
        ) : (
          <p className="animate-pulse text-[13px] text-muted">
            {isWaiting(forecast)
              ? "The weather service is busy, back within a minute…"
              : "Loading the 48-hour forecast…"}
          </p>
        )}
      </div>
    </section>
  );
}

/** What sets the risk at a checkpoint, or how calm it is. */
function weatherAt(checkpoint: Checkpoint): string {
  if (!checkpoint.weather || !checkpoint.risk) return "No forecast for this hour";
  const { reasons, level } = checkpoint.risk;
  if (reasons.length) return reasons.join(", ");
  return `${RISK_LABEL[level]} risk, wind ${Math.round(checkpoint.weather.wind_mph)} mph`;
}

interface PlayButtonProps {
  playing: boolean;
  disabled: boolean;
  onClick: () => void;
}

function PlayButton({ playing, disabled, onClick }: PlayButtonProps) {
  const icon = "col-start-1 row-start-1 size-5 fill-current transition duration-300 ease-glide";
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      aria-label={playing ? "Pause the forecast" : "Play the forecast"}
      // The margin puts its middle on the slider's track.
      className="mb-2 grid size-11 shrink-0 place-items-center rounded-full bg-sign text-white transition hover:brightness-115 active:scale-92 disabled:opacity-40"
    >
      <Play
        aria-hidden
        className={`${icon} translate-x-px ${playing ? "scale-50 opacity-0" : ""}`}
      />
      <Pause aria-hidden className={`${icon} ${playing ? "" : "scale-50 opacity-0"}`} />
    </button>
  );
}

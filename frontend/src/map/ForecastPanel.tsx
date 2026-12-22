import { Marker, type Map as MapLibreMap } from "maplibre-gl";
import { useEffect, useMemo, useState } from "react";
import { useHeatmap } from "../api/queries";
import type { HeatmapMetric, PlanRequest, RoutePlan } from "../api/types";
import { RiskLegend } from "../components/RiskBits";
import { formatClock, formatDuration } from "../lib/format";
import { truckProgress } from "../lib/progress";
import {
  HeatmapPainter,
  addHeatmapLayer,
  removeHeatmapLayer,
  setHeatmapVisible,
  showFrame,
} from "./heatmapLayer";

const LAST_HOUR = 48;
const HOUR_MS = 3_600_000;
const PLAY_HOURS_PER_SECOND = 4;
const TICKS = [0, 12, 24, 36, 48];

const METRICS: { id: HeatmapMetric; label: string }[] = [
  { id: "overall", label: "All" },
  { id: "wind", label: "Wind" },
  { id: "rain", label: "Rain" },
  { id: "snow", label: "Snow" },
];

interface ForecastPanelProps {
  map: MapLibreMap;
  request: PlanRequest;
  /** False while a new plan loads: the server then has no routes to reuse yet. */
  ready: boolean;
  route: RoutePlan;
  departure: string;
  /** A moment to jump to: the ETA of the checkpoint the driver picked. */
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
  const [hour, setHour] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [metric, setMetric] = useState<HeatmapMetric>("overall");
  const [visible, setVisible] = useState(true);

  const start = Date.parse(forecast.data?.departure ?? departure);
  const [shownMoment, setShownMoment] = useState(moment);
  if (moment !== shownMoment) {
    setShownMoment(moment);
    if (moment) {
      setHour(Math.min(LAST_HOUR, Math.max(0, (Date.parse(moment) - start) / HOUR_MS)));
      setPlaying(false);
    }
  }

  const painter = useMemo(
    () => (forecast.data ? new HeatmapPainter(forecast.data) : null),
    [forecast.data],
  );
  useEffect(() => {
    if (!painter) return;
    addHeatmapLayer(map, painter);
    return () => removeHeatmapLayer(map);
  }, [map, painter]);
  useEffect(() => {
    if (painter) showFrame(map, painter, metric, hour, playing);
  }, [map, painter, metric, hour, playing]);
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
  const truck = progress(start + hour * HOUR_MS);
  const lon = truck?.position[0];
  const lat = truck?.position[1];
  const marker = useMemo(() => new Marker({ element: truckElement() }), []);
  useEffect(() => {
    if (lon === undefined || lat === undefined) marker.remove();
    else marker.setLngLat([lon, lat]).addTo(map);
  }, [map, marker, lon, lat]);
  useEffect(() => () => void marker.remove(), [marker]);

  const zone = route.checkpoints[0]?.timezone;
  const quarterHour = Math.round(hour * 4) / 4;
  const clock = formatClock(new Date(start + quarterHour * HOUR_MS).toISOString(), zone);
  const tripShare = Math.min(1, route.duration_s / 3600 / LAST_HOUR);
  const disabled = !forecast.data;

  return (
    <section
      aria-label="48-hour weather forecast"
      className="absolute inset-x-3 bottom-9 mx-auto max-w-2xl rounded-xl bg-white/95 px-3 py-2.5 text-slate-700 shadow-lg backdrop-blur-sm"
    >
      <div className="flex items-center gap-3">
        <button
          type="button"
          disabled={disabled}
          onClick={() => setPlaying(!playing)}
          aria-label={playing ? "Pause the forecast" : "Play the forecast"}
          className="grid size-9 shrink-0 place-items-center rounded-full bg-slate-900 text-white transition hover:bg-slate-700 disabled:opacity-40"
        >
          <svg viewBox="0 0 16 16" className="size-3.5" fill="currentColor" aria-hidden>
            {playing ? <path d="M3 2h4v12H3zM9 2h4v12H9z" /> : <path d="M4 2l10 6-10 6z" />}
          </svg>
        </button>

        <div className="min-w-0 flex-1">
          <div className="flex items-baseline justify-between gap-3 px-2 tabular-nums">
            <p className="text-sm whitespace-nowrap">
              <span className="font-semibold text-slate-900">+{Math.floor(quarterHour)} h</span>{" "}
              {clock}
            </p>
            <p className="hidden truncate text-xs text-slate-500 sm:block">
              {truck
                ? `Truck near mile ${Math.round(truck.mile)} of ${Math.round(route.distance_miles)}`
                : `Route ${route.id} has arrived`}
            </p>
          </div>
          <input
            type="range"
            min={0}
            max={LAST_HOUR}
            step={0.25}
            value={hour}
            disabled={disabled}
            onChange={(event) => {
              setPlaying(false);
              setHour(Number(event.target.value));
            }}
            aria-label="Hours after departure"
            aria-valuetext={`${Math.floor(quarterHour)} hours after departure, ${clock}`}
            className="block w-full cursor-pointer accent-slate-900 disabled:cursor-default disabled:opacity-40"
          />
          <div className="px-2" aria-hidden>
            <div
              className="h-1 rounded-full bg-sky-500"
              style={{ width: `${tripShare * 100}%` }}
              title={`Route ${route.id} is on the road for ${formatDuration(route.duration_s)}`}
            />
            <div className="mt-0.5 flex justify-between text-[10px] text-slate-400 tabular-nums">
              {TICKS.map((tick) => (
                <span key={tick} className="w-0 overflow-visible whitespace-nowrap first:text-left">
                  <span className="inline-block -translate-x-1/2">
                    {tick ? `${tick} h` : "Leave"}
                  </span>
                </span>
              ))}
            </div>
          </div>
        </div>
      </div>

      <div className="mt-1.5 flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 border-t border-slate-100 pt-2 text-xs">
        <div className="flex items-center gap-1" role="group" aria-label="Weather shown">
          {METRICS.map(({ id, label }) => (
            <button
              key={id}
              type="button"
              aria-pressed={visible && metric === id}
              onClick={() => {
                setMetric(id);
                setVisible(!(visible && metric === id));
              }}
              title={
                visible && metric === id ? "Hide the heatmap" : `Show ${label.toLowerCase()} risk`
              }
              className={`rounded-full px-2.5 py-1 transition ${
                visible && metric === id
                  ? "bg-slate-900 text-white"
                  : "text-slate-600 hover:bg-slate-100"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
        {forecast.isError ? (
          <p role="alert" className="text-red-700">
            {forecast.error.message}{" "}
            <button type="button" onClick={() => void forecast.refetch()} className="underline">
              Try again
            </button>
          </p>
        ) : forecast.data ? (
          <RiskLegend />
        ) : (
          <p className="animate-pulse text-slate-500">Loading the 48-hour forecast…</p>
        )}
      </div>
    </section>
  );
}

function truckElement(): HTMLElement {
  const element = document.createElement("div");
  element.className = "truck-marker";
  element.title = "The truck at this hour";
  element.innerHTML =
    '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M2 6h12v9H2zM15 9h4l3 3v3h-7z"/><circle cx="6.5" cy="17" r="2"/><circle cx="17.5" cy="17" r="2"/></svg>';
  return element;
}

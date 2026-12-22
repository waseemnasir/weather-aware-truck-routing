import {
  Map as MapLibreMap,
  Marker,
  NavigationControl,
  Popup,
  setWorkerUrl,
  type MapGeoJSONFeature,
} from "maplibre-gl";
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?url";
import { useEffect, useEffectEvent, useRef, useState, type ReactNode } from "react";
import type { CheckpointRef, Plan } from "../api/types";
import { formatDuration, formatMiles } from "../lib/format";
import { labelPosition, planBounds } from "../lib/geo";
import { checkpointFeatureId } from "../lib/mapData";
import { RISK_COLOR } from "../lib/risk";
import { LAYERS, SOURCES, STYLE_URL, addTripLayers, setPlanData, showRoute } from "./layers";
import { checkpointPopupHtml } from "./popup";

interface MapViewProps {
  plan: Plan | undefined;
  selectedRouteId: string | null;
  /** Checkpoint to highlight, e.g. while its table row is hovered. */
  highlighted: CheckpointRef | null;
  /** Checkpoint to bring into view, e.g. after its table row is clicked. */
  focused: CheckpointRef | null;
  onSelectRoute: (routeId: string) => void;
  onSelectCheckpoint: (checkpoint: CheckpointRef) => void;
  /** Controls that draw on the map themselves; rendered once it is ready. */
  children?: (map: MapLibreMap) => ReactNode;
}

// MapLibre 6 looks for its worker next to its own module file, which the bundler
// moves; point it at the copy Vite serves and emits instead.
setWorkerUrl(workerUrl);

const US_CENTER: [number, number] = [-98.5, 39.5];
const CHECKPOINT_LAYERS = [LAYERS.checkpoints, LAYERS.otherCheckpoints];

function showWholeTrip(map: MapLibreMap, plan: Plan): void {
  const bounds = planBounds(plan);
  if (!bounds) return;
  map.resize(); // the forecast panel may just have taken some of the map's height
  const { clientWidth, clientHeight } = map.getContainer();
  const padding = Math.min(56, 0.14 * Math.min(clientWidth, clientHeight));
  map.fitBounds(bounds, { padding, maxZoom: 9, duration: 700 });
}

export function MapView({
  plan,
  selectedRouteId,
  highlighted,
  focused,
  onSelectRoute,
  onSelectCheckpoint,
  children,
}: MapViewProps) {
  const container = useRef<HTMLDivElement>(null);
  const [map, setMap] = useState<MapLibreMap | null>(null);

  const selectRoute = useEffectEvent((routeId: string) => onSelectRoute(routeId));
  const selectCheckpoint = useEffectEvent((ref: CheckpointRef) => onSelectCheckpoint(ref));
  const findCheckpoint = useEffectEvent((ref: CheckpointRef) => {
    const routeIndex = plan?.routes.findIndex((route) => route.id === ref.routeId) ?? -1;
    const checkpoint = plan?.routes[routeIndex]?.checkpoints[ref.index];
    return checkpoint ? { routeIndex, checkpoint } : null;
  });

  // The map is created once; everything after this updates it in place.
  useEffect(() => {
    if (!container.current) return;
    const instance = new MapLibreMap({
      container: container.current,
      style: STYLE_URL,
      center: US_CENTER,
      zoom: 3.4,
      attributionControl: { compact: true },
      dragRotate: false,
      pitchWithRotate: false,
    });
    instance.addControl(new NavigationControl({ showCompass: false }), "top-right");
    instance.touchZoomRotate.disableRotation();

    const popup = new Popup({
      closeButton: false,
      closeOnClick: false,
      offset: 12,
      maxWidth: "280px",
    });
    let hoveredCheckpoint: number | null = null;
    let hoveredRoute: number | null = null;

    const setHover = (source: string, previous: number | null, next: number | null) => {
      if (previous !== null) instance.setFeatureState({ source, id: previous }, { hover: false });
      if (next !== null) instance.setFeatureState({ source, id: next }, { hover: true });
    };
    const refOf = (feature: MapGeoJSONFeature | undefined): CheckpointRef | null =>
      feature
        ? { routeId: String(feature.properties.route), index: Number(feature.properties.index) }
        : null;

    // "style.load" rather than "load": routes need not wait for the basemap's tiles.
    instance.once("style.load", () => {
      addTripLayers(instance);

      // Checkpoints answer to the mouse on every route, not just the selected one.
      for (const layer of CHECKPOINT_LAYERS) {
        instance.on("mousemove", layer, (event) => {
          const ref = refOf(event.features?.[0]);
          const found = ref && findCheckpoint(ref);
          if (!ref || !found) return;
          const id = checkpointFeatureId(found.routeIndex, ref.index);
          if (id !== hoveredCheckpoint) setHover(SOURCES.checkpoints, hoveredCheckpoint, id);
          hoveredCheckpoint = id;
          instance.getCanvas().style.cursor = "pointer";
          popup
            .setLngLat([found.checkpoint.lon, found.checkpoint.lat])
            .setHTML(checkpointPopupHtml(ref.routeId, found.checkpoint))
            .addTo(instance);
        });
        instance.on("mouseleave", layer, () => {
          setHover(SOURCES.checkpoints, hoveredCheckpoint, null);
          hoveredCheckpoint = null;
          instance.getCanvas().style.cursor = "";
          popup.remove();
        });
        instance.on("click", layer, (event) => {
          const ref = refOf(event.features?.[0]);
          if (ref) selectCheckpoint(ref);
        });
      }

      instance.on("mousemove", LAYERS.hitArea, (event) => {
        const id = event.features?.[0]?.id;
        const next = typeof id === "number" ? id : null;
        if (next !== hoveredRoute) setHover(SOURCES.lines, hoveredRoute, next);
        hoveredRoute = next;
        if (hoveredCheckpoint === null) instance.getCanvas().style.cursor = "pointer";
      });
      instance.on("mouseleave", LAYERS.hitArea, () => {
        setHover(SOURCES.lines, hoveredRoute, null);
        hoveredRoute = null;
        if (hoveredCheckpoint === null) instance.getCanvas().style.cursor = "";
      });
      instance.on("click", LAYERS.hitArea, (event) => {
        // A click on a checkpoint is handled above; don't also switch routes.
        if (instance.queryRenderedFeatures(event.point, { layers: CHECKPOINT_LAYERS }).length)
          return;
        const route = event.features?.[0]?.properties.route;
        if (typeof route === "string") selectRoute(route);
      });

      setMap(instance);
    });

    return () => {
      popup.remove();
      instance.remove();
    };
  }, []);

  // New plan: redraw everything. Frame the trip too, unless its routes are on screen already
  // and the driver only changed the load or the sampling.
  const framed = useRef("");
  useEffect(() => {
    if (!map) return;
    setPlanData(map, plan);
    if (!plan) return;
    const bounds = JSON.stringify(planBounds(plan));
    if (bounds !== framed.current) showWholeTrip(map, plan);
    framed.current = bounds;
  }, [map, plan]);

  // The selected route is drawn on top, in risk colours.
  useEffect(() => {
    if (map) showRoute(map, selectedRouteId);
  }, [map, selectedRouteId]);

  // A label for each route, placed where the routes are farthest apart. Three small
  // markers are cheap to rebuild, so selection changes simply redraw them.
  useEffect(() => {
    if (!map || !plan) return;
    const markers = plan.routes.flatMap((route) => {
      const position = labelPosition(
        route,
        plan.routes.filter((other) => other !== route),
      );
      if (!position) return [];
      const element = document.createElement("button");
      element.type = "button";
      element.className = "route-label";
      element.title = `Show route ${route.id}`;
      element.dataset.selected = String(route.id === selectedRouteId);
      const worst = route.risk.worst ?? "unknown";
      element.innerHTML = `<span class="route-label-id" style="--risk:${RISK_COLOR[worst]}">${route.id}</span>${formatMiles(route.distance_miles)} · ${formatDuration(route.duration_s)}${route.recommended ? ' <span class="route-label-star">★</span>' : ""}`;
      element.addEventListener("click", (event) => {
        event.stopPropagation();
        selectRoute(route.id);
      });
      return [new Marker({ element }).setLngLat(position).addTo(map)];
    });
    return () => {
      for (const marker of markers) marker.remove();
    };
  }, [map, plan, selectedRouteId]);

  // Highlight a checkpoint from outside the map (its table row is hovered).
  useEffect(() => {
    if (!map || !highlighted) return;
    const found = findCheckpoint(highlighted);
    if (!found) return;
    const target = {
      source: SOURCES.checkpoints,
      id: checkpointFeatureId(found.routeIndex, highlighted.index),
    };
    map.setFeatureState(target, { hover: true });
    const popup = new Popup({
      closeButton: false,
      closeOnClick: false,
      offset: 12,
      maxWidth: "280px",
    })
      .setLngLat([found.checkpoint.lon, found.checkpoint.lat])
      .setHTML(checkpointPopupHtml(highlighted.routeId, found.checkpoint))
      .addTo(map);
    return () => {
      map.setFeatureState(target, { hover: false });
      popup.remove();
    };
  }, [map, highlighted]);

  // Bring a checkpoint into view when it is picked from the table.
  useEffect(() => {
    if (!map || !focused) return;
    const found = findCheckpoint(focused);
    if (found) {
      map.easeTo({
        center: [found.checkpoint.lon, found.checkpoint.lat],
        zoom: Math.max(map.getZoom(), 7),
      });
    }
  }, [map, focused]);

  return (
    <>
      <div ref={container} className="min-h-0 flex-1" aria-label="Route map" role="region" />
      {map && plan && (
        <button
          type="button"
          onClick={() => showWholeTrip(map, plan)}
          className="absolute top-2.5 left-3 rounded-md bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 shadow-md hover:text-slate-950"
        >
          Whole trip
        </button>
      )}
      {map && children?.(map)}
    </>
  );
}

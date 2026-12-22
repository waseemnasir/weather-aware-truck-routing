import {
  AttributionControl,
  Map as MapLibreMap,
  Marker,
  NavigationControl,
  Popup,
  setWorkerUrl,
  type MapGeoJSONFeature,
} from "maplibre-gl";
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url";
import { useEffect, useEffectEvent, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Route } from "lucide-react";
import type { CheckpointRef, Place, Plan } from "../api/types";
import { EXAMPLES, type ExampleTrip } from "../lib/examples";
import { arcBetween, boundsOf, planBounds, type Bounds, type Position } from "../lib/geo";
import { checkpointFeatureId } from "../lib/mapData";
import { animate } from "../lib/motion";
import { BASEMAP, retireOutline } from "./basemap";
import {
  CHECKPOINT_LAYERS,
  HIT_AREA,
  SOURCES,
  addTripLayers,
  drawOtherRoutes,
  drawRoute,
  runComet,
  selectRoute,
  setArcs,
  setPlanData,
} from "./layers";
import { cornerElement, exampleElement, pinElement } from "./markers";
import { checkpointPopupHtml } from "./popup";
import { frame, insets } from "./stage";
import { useCamera } from "./useCamera";
import { useRouteLabels } from "./useRouteLabels";

interface MapViewProps {
  /** The places chosen so far. */
  origin: Place | null;
  destination: Place | null;
  /** The routes between those places, once they are planned. */
  plan: Plan | undefined;
  planning: boolean;
  selectedRouteId: string | null;
  /** Checkpoint to highlight, e.g. while its table row is hovered. */
  highlighted: CheckpointRef | null;
  /** Checkpoint to bring into view, e.g. after its table row is clicked. */
  focused: CheckpointRef | null;
  onSelectRoute: (routeId: string) => void;
  onSelectCheckpoint: (checkpoint: CheckpointRef) => void;
  onTryExample: (example: ExampleTrip) => void;
  /** Controls that draw on the map themselves; rendered once it is ready. */
  children?: (map: MapLibreMap) => ReactNode;
}

// MapLibre 6 looks for its worker next to its own module file, which the bundler
// moves; point it at the copy Vite serves and emits instead. Vite names that one .js:
// some hosts do not know .mjs, and a browser refuses a worker that is not JavaScript.
setWorkerUrl(workerUrl);

const LOWER_48: Bounds = [
  [-124, 25.5],
  [-67.5, 49],
];
const POPUP = { closeButton: false, closeOnClick: false, offset: 14, maxWidth: "290px" };
const FIRST_DRAWING_MS = 1600;
const NEXT_DRAWING_MS = 750;

const positionOf = (place: Place): Position => [place.lon, place.lat];

/** MapLibre opens the map credits on load; a trip needs the room, so leave only their button. */
function foldAttribution(map: MapLibreMap): void {
  const credits = map.getContainer().querySelector(".maplibregl-ctrl-attrib");
  credits?.classList.remove("maplibregl-compact-show");
  credits?.removeAttribute("open");
}

function usePin(map: MapLibreMap | null, kind: "origin" | "destination", place: Place | null) {
  useEffect(() => {
    if (!map || !place) return;
    const anchor = kind === "origin" ? "center" : "bottom";
    const pin = new Marker({ element: pinElement(kind), anchor })
      .setLngLat(positionOf(place))
      .addTo(map);
    return () => void pin.remove();
  }, [map, kind, place]);
}

export function MapView({
  origin,
  destination,
  plan,
  planning,
  selectedRouteId,
  highlighted,
  focused,
  onSelectRoute,
  onSelectCheckpoint,
  onTryExample,
  children,
}: MapViewProps) {
  const container = useRef<HTMLDivElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const [map, setMap] = useState<MapLibreMap | null>(null);
  const [corner] = useState(cornerElement);

  const pickRoute = useEffectEvent((routeId: string) => onSelectRoute(routeId));
  const pickCheckpoint = useEffectEvent((ref: CheckpointRef) => onSelectCheckpoint(ref));
  const tryExample = useEffectEvent((example: ExampleTrip) => onTryExample(example));
  const findCheckpoint = useEffectEvent((ref: CheckpointRef) => {
    const routeIndex = plan?.routes.findIndex((route) => route.id === ref.routeId) ?? -1;
    const checkpoint = plan?.routes[routeIndex]?.checkpoints[ref.index];
    return checkpoint ? { routeIndex, checkpoint } : null;
  });

  // The map is created once; everything after this updates it in place.
  useEffect(() => {
    if (!container.current || !stage.current) return;
    const free = stage.current;
    const instance = new MapLibreMap({
      container: container.current,
      style: BASEMAP,
      attributionControl: false,
      dragRotate: false,
      pitchWithRotate: false,
    });
    retireOutline(instance);
    frame(instance, free, LOWER_48, 0);
    instance.addControl(new NavigationControl({ showCompass: false }), "top-right");
    instance.addControl({ onAdd: () => corner, onRemove: () => corner.remove() }, "top-right");
    instance.addControl(new AttributionControl({ compact: true }), "top-right");
    instance.touchZoomRotate.disableRotation();

    const popup = new Popup(POPUP);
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
      instance.on("mousemove", CHECKPOINT_LAYERS, (event) => {
        const ref = refOf(event.features?.[0]);
        const found = ref && findCheckpoint(ref);
        if (!ref || !found) return;
        const id = checkpointFeatureId(found.routeIndex, ref.index);
        if (id === hoveredCheckpoint) return;
        setHover(SOURCES.checkpoints, hoveredCheckpoint, id);
        hoveredCheckpoint = id;
        instance.getCanvas().style.cursor = "pointer";
        popup.setPadding(insets(instance, free)); // the panels lie over the map's edges
        popup
          .setLngLat([found.checkpoint.lon, found.checkpoint.lat])
          .setHTML(checkpointPopupHtml(ref.routeId, found.checkpoint))
          .addTo(instance);
      });
      instance.on("mouseleave", CHECKPOINT_LAYERS, () => {
        setHover(SOURCES.checkpoints, hoveredCheckpoint, null);
        hoveredCheckpoint = null;
        instance.getCanvas().style.cursor = "";
        popup.remove();
      });
      instance.on("click", CHECKPOINT_LAYERS, (event) => {
        const ref = refOf(event.features?.[0]);
        if (ref) pickCheckpoint(ref);
      });

      instance.on("mousemove", HIT_AREA, (event) => {
        const id = event.features?.[0]?.id;
        const next = typeof id === "number" ? id : null;
        if (next !== hoveredRoute) setHover(SOURCES.routes, hoveredRoute, next);
        hoveredRoute = next;
        if (hoveredCheckpoint === null) instance.getCanvas().style.cursor = "pointer";
      });
      instance.on("mouseleave", HIT_AREA, () => {
        setHover(SOURCES.routes, hoveredRoute, null);
        hoveredRoute = null;
        if (hoveredCheckpoint === null) instance.getCanvas().style.cursor = "";
      });
      instance.on("click", HIT_AREA, (event) => {
        // A click on a checkpoint is handled above; don't also switch routes.
        if (instance.queryRenderedFeatures(event.point, { layers: CHECKPOINT_LAYERS }).length)
          return;
        const route = event.features?.[0]?.properties.route;
        if (typeof route === "string") pickRoute(route);
      });

      setMap(instance);
    });

    return () => {
      popup.remove();
      instance.remove();
    };
  }, [corner]);

  usePin(map, "origin", origin);
  usePin(map, "destination", destination);

  // The camera follows the trip: first the chosen places, then the routes between them.
  const inView = useMemo(() => {
    const places = [origin, destination].filter((place) => place !== null).map(positionOf);
    return JSON.stringify((plan ? planBounds(plan) : boundsOf(places)) ?? LOWER_48);
  }, [origin, destination, plan]);
  const camera = useCamera(map, stage, inView);

  // Until there are routes, arcs: the examples, or the trip in the form.
  const idle = !origin && !destination && !plan;
  useEffect(() => {
    if (!map) return;
    if (idle) {
      setArcs(
        map,
        EXAMPLES.map((example) => [positionOf(example.origin), positionOf(example.destination)]),
      );
      const labels = EXAMPLES.map((example) => {
        const arc = arcBetween(positionOf(example.origin), positionOf(example.destination));
        const element = exampleElement(example.name, () => tryExample(example));
        return new Marker({ element, anchor: "bottom", offset: [0, -7] })
          .setLngLat(arc[Math.floor(arc.length / 2)]!)
          .addTo(map);
      });
      return () => {
        for (const label of labels) label.remove();
      };
    }
    foldAttribution(map);
    setArcs(
      map,
      origin && destination && !plan ? [[positionOf(origin), positionOf(destination)]] : [],
    );
  }, [map, idle, origin, destination, plan]);
  useEffect(() => {
    if (map && planning && !plan) return runComet(map);
  }, [map, planning, plan]);

  // A new trip draws itself from the origin. Picking another route draws that one again,
  // and a new plan along the same roads only changes the colours.
  const slot = plan?.routes.findIndex((route) => route.id === selectedRouteId) ?? -1;
  const drawn = useRef({ roads: "", slot: -1 });
  useEffect(() => {
    if (map) setPlanData(map, plan);
  }, [map, plan]);
  useEffect(() => {
    const route = plan?.routes[slot];
    if (!map || !route) return;
    const newTrip = drawn.current.roads !== inView;
    selectRoute(map, slot);
    if (!newTrip) drawOtherRoutes(map, 1);
    if (!newTrip && drawn.current.slot === slot) {
      drawRoute(map, route, slot, 1);
      return;
    }
    return animate(newTrip ? FIRST_DRAWING_MS : NEXT_DRAWING_MS, (share) => {
      if (newTrip) drawOtherRoutes(map, share);
      drawRoute(map, route, slot, share);
      if (share === 1) drawn.current = { roads: inView, slot };
    });
  }, [map, plan, inView, slot]);

  useRouteLabels(map, stage, plan, selectedRouteId, onSelectRoute);

  // Highlight a checkpoint from outside the map (its table row is hovered).
  useEffect(() => {
    if (!map || !stage.current || !highlighted) return;
    const found = findCheckpoint(highlighted);
    if (!found) return;
    const target = {
      source: SOURCES.checkpoints,
      id: checkpointFeatureId(found.routeIndex, highlighted.index),
    };
    map.setFeatureState(target, { hover: true });
    const place: Position = [found.checkpoint.lon, found.checkpoint.lat];
    const padding = insets(map, stage.current);
    const popup = new Popup({ ...POPUP, padding })
      .setLngLat(place)
      .setHTML(checkpointPopupHtml(highlighted.routeId, found.checkpoint))
      .addTo(map);
    // On a map zoomed in elsewhere the checkpoint is out of sight, until the map moves there.
    const { clientWidth, clientHeight } = map.getContainer();
    const follow = () => {
      const { x, y } = map.project(place);
      const inSight =
        x >= padding.left &&
        x <= clientWidth - padding.right &&
        y >= padding.top &&
        y <= clientHeight - padding.bottom;
      popup.getElement().style.visibility = inSight ? "" : "hidden";
    };
    follow();
    map.on("move", follow);
    return () => {
      map.off("move", follow);
      map.setFeatureState(target, { hover: false });
      popup.remove();
    };
  }, [map, highlighted]);

  // Bring a checkpoint into view when it is picked from the table.
  const lookAt = useEffectEvent(camera.lookAt);
  useEffect(() => {
    const found = focused && findCheckpoint(focused);
    if (found) lookAt([found.checkpoint.lon, found.checkpoint.lat]);
  }, [map, focused]);

  return (
    <>
      <div
        // Isolated, so that the truck and the popups pass under the panels, not over them.
        className={`isolate col-start-1 row-start-1 transition-opacity duration-700 beside:col-end-3 beside:row-end-3 ${map ? "" : "opacity-0"}`}
      >
        {/* Its class list must not change here: MapLibre adds its own classes to it. */}
        <div
          ref={container}
          className="size-full [container-type:size]"
          aria-label="Route map"
          role="region"
        />
      </div>
      <div
        ref={stage}
        className="pointer-events-none z-1 col-start-1 row-start-1 mb-(--overlap) beside:col-start-2"
      />
      {map &&
        plan &&
        createPortal(
          <button
            type="button"
            onClick={camera.showAll}
            aria-label="Whole trip"
            title="Whole trip"
            className="grid size-full animate-rise place-items-center"
          >
            <Route aria-hidden className="size-4.5" />
          </button>,
          corner,
        )}
      {map && children?.(map)}
    </>
  );
}

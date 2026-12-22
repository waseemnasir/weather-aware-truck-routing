import type { Map as MapLibreMap } from "maplibre-gl";
import { useEffect, useEffectEvent, useRef, type RefObject } from "react";
import type { Bounds, Position } from "../lib/geo";
import { frame, insets } from "./stage";

const TRIP_MS = 1100;
const RESIZE_MS = 400;

interface Camera {
  /** Back to the whole view. */
  showAll: () => void;
  lookAt: (place: Position) => void;
}

/**
 * Keeps `view` in the free part of the map: when it changes and when the window changes its
 * size, until the driver moves the map. It is the text of its bounds, so that a new plan
 * along the same roads does not move a map the driver zoomed.
 */
export function useCamera(
  map: MapLibreMap | null,
  stage: RefObject<HTMLElement | null>,
  view: string,
): Camera {
  const follows = useRef(true);
  const arrival = useRef(0); // when the present move ends

  function show(duration: number) {
    if (!map || !stage.current) return;
    follows.current = true;
    arrival.current = performance.now() + duration;
    frame(map, stage.current, JSON.parse(view) as Bounds, duration);
  }
  const showView = useEffectEvent(show);

  useEffect(() => showView(TRIP_MS), [map, view]);

  useEffect(() => {
    if (!map || !stage.current) return;
    const letGo = ({ originalEvent }: { originalEvent?: unknown }) => {
      if (originalEvent) follows.current = false; // a hand moved it, not this code
    };
    const observer = new ResizeObserver(() => {
      if (!follows.current) return;
      showView(Math.max(RESIZE_MS, arrival.current - performance.now()));
      map.redraw(); // at once: a canvas that changes its size is empty
    });
    observer.observe(stage.current);
    map.on("movestart", letGo);
    return () => {
      observer.disconnect();
      map.off("movestart", letGo);
    };
  }, [map, stage]);

  function lookAt(place: Position) {
    if (!map || !stage.current) return;
    follows.current = false;
    const { top, right, bottom, left } = insets(map, stage.current);
    map.easeTo({
      center: place,
      zoom: Math.max(map.getZoom(), 7),
      offset: [(left - right) / 2, (top - bottom) / 2], // the middle of the free part
      duration: 900,
    });
  }
  return { showAll: () => show(TRIP_MS), lookAt };
}

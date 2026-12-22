import { Marker, type Map as MapLibreMap } from "maplibre-gl";
import { useEffect, useEffectEvent, useRef, type RefObject } from "react";
import type { Plan } from "../api/types";
import { evenlyAlong, routeCoordinates } from "../lib/geo";
import { findSpots, labelOffset, type Box, type Point, type Size, type Spot } from "../lib/labels";
import { routeLabelElement } from "./markers";
import { controlBoxes, insets } from "./stage";

const ROAD_POINTS = 200;
const EDGE_PX = 4; // between a label and the edge of the free part of the map

/**
 * A label beside every route, with a tail that points at its road. A click selects the route.
 * They find their places anew whenever the map has moved, so they never cover each other.
 */
export function useRouteLabels(
  map: MapLibreMap | null,
  stage: RefObject<HTMLElement | null>,
  plan: Plan | undefined,
  selectedRouteId: string | null,
  onSelectRoute: (routeId: string) => void,
): void {
  const pickRoute = useEffectEvent((routeId: string) => onSelectRoute(routeId));
  const elements = useRef(new Map<string, HTMLElement>());

  useEffect(() => {
    if (!map || !stage.current || !plan) return;
    const free = stage.current;
    const shown = elements.current;
    const labels = plan.routes.map((route) => {
      const element = routeLabelElement(route, () => pickRoute(route.id));
      element.style.visibility = "hidden"; // until it has a place
      shown.set(route.id, element);
      const road = evenlyAlong(routeCoordinates(route), ROAD_POINTS);
      const marker = new Marker({ element }).setLngLat(road[0]!).addTo(map);
      return { road, element, marker };
    });
    let spots: (Spot | null)[] = [];

    function arrange() {
      if (!map || map.isMoving()) return; // the end of the move calls again
      const roads = labels.map(({ road }) =>
        road.map((place): Point => {
          const { x, y } = map.project(place);
          return [x, y];
        }),
      );
      const sizes = labels.map(({ element }): Size => [element.offsetWidth, element.offsetHeight]);
      const taken = [...pinBoxes(roads[0]!), ...controlBoxes(map)];
      const next = findSpots(roads, sizes, freeBox(map, free), taken, spots);
      next.forEach((spot, i) => {
        const { road, element, marker } = labels[i]!;
        element.style.visibility = spot ? "" : "hidden";
        if (!spot) return;
        marker.setLngLat(road[spot.index]!).setOffset(labelOffset(spot.side, sizes[i]!));
        if (spots[i]?.index === spot.index && spots[i].side === spot.side) return;
        element.setAttribute("data-side", spot.side);
        for (const animation of element.firstElementChild!.getAnimations()) {
          animation.cancel(); // it pops out of the road at its new place
          animation.play();
        }
      });
      spots = next;
    }
    arrange();
    map.on("moveend", arrange);
    return () => {
      map.off("moveend", arrange);
      for (const { marker } of labels) marker.remove();
      shown.clear();
    };
  }, [map, stage, plan]);

  useEffect(() => {
    for (const [routeId, element] of elements.current) {
      element.setAttribute("data-selected", String(routeId === selectedRouteId));
    }
  }, [map, plan, selectedRouteId]);
}

/** The part of the map that the panels leave free, but for a narrow edge. */
function freeBox(map: MapLibreMap, stage: HTMLElement): Box {
  const { top, right, bottom, left } = insets(map, stage);
  const { clientWidth, clientHeight } = map.getContainer();
  return {
    left: left + EDGE_PX,
    top: top + EDGE_PX,
    right: clientWidth - right - EDGE_PX,
    bottom: clientHeight - bottom - EDGE_PX,
  };
}

/** The ring at the start of the road and the pin at its end, see markers.ts. */
function pinBoxes(road: Point[]): Box[] {
  const [[startX, startY], [endX, endY]] = [road[0]!, road[road.length - 1]!];
  return [
    { left: startX - 12, top: startY - 12, right: startX + 12, bottom: startY + 12 },
    { left: endX - 16, top: endY - 39, right: endX + 16, bottom: endY + 2 },
  ];
}

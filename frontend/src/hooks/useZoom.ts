import type { Map as MapLibreMap } from "maplibre-gl";
import { useCallback, useSyncExternalStore } from "react";

/** The map's zoom to the nearest half level, so that a smooth zoom takes only a few updates. */
export function useZoom(map: MapLibreMap): number {
  const subscribe = useCallback(
    (onChange: () => void) => {
      const zooming = map.on("zoom", onChange);
      return () => zooming.unsubscribe();
    },
    [map],
  );
  return useSyncExternalStore(subscribe, () => Math.round(map.getZoom() * 2) / 2);
}

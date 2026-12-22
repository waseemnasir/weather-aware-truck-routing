import type { CheckpointRef, Plan, PlanRequest } from "../api/types";
import { ForecastPanel } from "./ForecastPanel";
import { MapView } from "./MapView";

interface TripMapProps {
  request: PlanRequest | null;
  plan: Plan | undefined;
  /** False while a newer plan is loading and `plan` is still the previous one. */
  current: boolean;
  selectedRouteId: string | null;
  highlighted: CheckpointRef | null;
  focused: CheckpointRef | null;
  onSelectRoute: (routeId: string) => void;
  onSelectCheckpoint: (checkpoint: CheckpointRef) => void;
}

/**
 * The map with its forecast slider. Loaded on demand (hence the default export):
 * MapLibre is most of the app's code, and the form should not have to wait for it.
 */
export default function TripMap({ request, plan, current, ...view }: TripMapProps) {
  const { selectedRouteId, focused } = view;
  const route = plan?.routes.find((candidate) => candidate.id === selectedRouteId);
  const focusedEta =
    focused?.routeId === selectedRouteId ? route?.checkpoints[focused?.index ?? -1]?.eta : null;

  return (
    <MapView plan={plan} {...view}>
      {(map) =>
        request &&
        plan &&
        route && (
          <ForecastPanel
            key={JSON.stringify([request.origin, request.destination])} // start over on a new trip
            map={map}
            request={request}
            ready={current}
            route={route}
            departure={plan.departure}
            moment={focusedEta ?? null}
          />
        )
      }
    </MapView>
  );
}

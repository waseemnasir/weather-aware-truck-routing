import type { CheckpointRef, Place, Plan, PlanRequest } from "../api/types";
import type { ExampleTrip } from "../lib/examples";
import { ForecastPanel } from "./ForecastPanel";
import { MapView } from "./MapView";

interface TripMapProps {
  origin: Place | null;
  destination: Place | null;
  request: PlanRequest | null;
  plan: Plan | undefined;
  /** False while a newer plan is loading and `plan` is still the previous one. */
  current: boolean;
  planning: boolean;
  selectedRouteId: string | null;
  highlighted: CheckpointRef | null;
  focused: CheckpointRef | null;
  onSelectRoute: (routeId: string) => void;
  onSelectCheckpoint: (checkpoint: CheckpointRef) => void;
  onTryExample: (example: ExampleTrip) => void;
}

/**
 * The map with its forecast slider. Loaded on demand (hence the default export):
 * MapLibre is most of the app's code, and the form should not have to wait for it.
 */
export default function TripMap({ request, current, ...view }: TripMapProps) {
  const { plan, selectedRouteId, focused } = view;
  const route = plan?.routes.find((candidate) => candidate.id === selectedRouteId);
  const focusedEta =
    focused?.routeId === selectedRouteId ? route?.checkpoints[focused?.index ?? -1]?.eta : null;

  return (
    <MapView {...view}>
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

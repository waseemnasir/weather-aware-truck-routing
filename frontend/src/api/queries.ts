import {
  keepPreviousData,
  queryOptions,
  useQuery,
  useQueryClient,
  type UseQueryResult,
} from "@tanstack/react-query";
import { useDebouncedValue } from "../hooks/useDebouncedValue";
import type { PixelMix } from "../lib/heatmap";
import { mixInWorker } from "../lib/mixInWorker";
import { ApiError, api } from "./client";
import { askInstead, postTrip } from "./relay";
import { whenUp } from "./server";
import type { HeatmapData, Place, Plan, PlanRequest, TimezoneInfo } from "./types";

/**
 * Asks once more after trouble that may pass, and waits when it is known how long. Not when
 * neither the server nor this browser could get the weather: that has taken long enough.
 */
const patiently = {
  retry: (failures: number, error: Error) =>
    error instanceof ApiError &&
    error.mayPass &&
    error.weatherUrls.length === 0 &&
    failures < (error.waitS ? 3 : 1),
  retryDelay: (_: number, error: Error) => ((error instanceof ApiError && error.waitS) || 1) * 1000,
};

/** True while a query waits for its turn at the weather service, which can take a minute. */
export function isWaiting({ fetchStatus, failureReason }: UseQueryResult): boolean {
  return (
    fetchStatus === "fetching" && failureReason instanceof ApiError && failureReason.waitS !== null
  );
}

export function usePlaceSuggestions(text: string, enabled: boolean) {
  const query = useDebouncedValue(text.trim(), 250);
  return useQuery<Place[]>({
    queryKey: ["geocode", query.toLowerCase()],
    queryFn: whenUp((signal) =>
      api<{ results: Place[] }>(`/api/geocode?q=${encodeURIComponent(query)}`, { signal }).then(
        (data) => data.results,
      ),
    ),
    enabled: enabled && query.length >= 3,
    staleTime: Infinity,
    placeholderData: keepPreviousData,
    retry: false,
  });
}

export function useTimezone(place: Place | null) {
  return useQuery<TimezoneInfo>({
    queryKey: ["timezone", place?.lat, place?.lon],
    queryFn: whenUp((signal) =>
      api<TimezoneInfo>(`/api/timezone?lat=${place?.lat}&lon=${place?.lon}`, { signal }).catch(
        async (error: unknown) => {
          const [answer] = await askInstead(error, signal);
          return answer!.body as TimezoneInfo; // Open-Meteo names the zone in the same field
        },
      ),
    ),
    enabled: place !== null,
    staleTime: 60 * 60 * 1000,
    ...patiently,
  });
}

function planOptions(request: PlanRequest | null) {
  return queryOptions<Plan>({
    queryKey: ["plan", request],
    queryFn: whenUp((signal) => postTrip<Plan>("/api/plan", request!, signal)),
    staleTime: 5 * 60 * 1000,
    ...patiently,
  });
}

export function sameEnds(a: PlanRequest, b: PlanRequest): boolean {
  return (
    a.origin.lat === b.origin.lat &&
    a.origin.lon === b.origin.lon &&
    a.destination.lat === b.destination.lat &&
    a.destination.lon === b.destination.lon
  );
}

export function usePlan(request: PlanRequest | null) {
  return useQuery({
    ...planOptions(request),
    enabled: request !== null,
    // The same trip with another load or sampling keeps its last plan on screen meanwhile.
    placeholderData: (last, lastQuery) => {
      const before = lastQuery?.queryKey[1] as PlanRequest | null | undefined;
      return request && before && sameEnds(request, before) ? last : undefined;
    },
  });
}

/**
 * Starts planning before the button is pressed. Comparing long truck routes takes TomTom
 * several seconds; by the time the driver has checked the form, the answer is often there.
 */
export function usePreparePlan(): (request: PlanRequest) => void {
  const client = useQueryClient();
  return (request) => void client.prefetchQuery(planOptions(request));
}

/** The forecast as the server sent it, and what is needed to paint it. */
export interface Forecast {
  data: HeatmapData;
  mix: PixelMix;
}

/**
 * The 48-hour forecast over the trip corridor. It waits for the plan (`ready`), whose
 * routes and checkpoint forecasts the server then reuses.
 */
export function useHeatmap(request: PlanRequest, ready: boolean) {
  return useQuery<Forecast>({
    queryKey: ["heatmap", request],
    queryFn: whenUp(async (signal) => {
      const data = await postTrip<HeatmapData>("/api/heatmap", request, signal);
      return { data, mix: await mixInWorker(data) };
    }),
    enabled: ready,
    staleTime: 10 * 60 * 1000,
    placeholderData: keepPreviousData, // no gap while the sampling changes
    ...patiently,
  });
}

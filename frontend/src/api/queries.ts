import { keepPreviousData, queryOptions, useQuery, useQueryClient } from "@tanstack/react-query";
import { useDebouncedValue } from "../hooks/useDebouncedValue";
import { ApiError, api } from "./client";
import type { HeatmapData, Place, Plan, PlanRequest, TimezoneInfo } from "./types";

/** Retry once on server or network trouble; a 4xx will not get better by retrying. */
function retryServerErrors(failures: number, error: Error): boolean {
  return (
    failures < 1 && (!(error instanceof ApiError) || error.status === 0 || error.status >= 500)
  );
}

export function usePlaceSuggestions(text: string, enabled: boolean) {
  const query = useDebouncedValue(text.trim(), 250);
  return useQuery<Place[]>({
    queryKey: ["geocode", query.toLowerCase()],
    queryFn: ({ signal }) =>
      api<{ results: Place[] }>(`/api/geocode?q=${encodeURIComponent(query)}`, { signal }).then(
        (data) => data.results,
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
    queryFn: ({ signal }) =>
      api<TimezoneInfo>(`/api/timezone?lat=${place?.lat}&lon=${place?.lon}`, { signal }),
    enabled: place !== null,
    staleTime: 60 * 60 * 1000,
    retry: retryServerErrors,
  });
}

function planOptions(request: PlanRequest | null) {
  return queryOptions<Plan>({
    queryKey: ["plan", request],
    queryFn: ({ signal }) =>
      api<Plan>("/api/plan", { method: "POST", body: JSON.stringify(request), signal }),
    staleTime: 5 * 60 * 1000,
    retry: retryServerErrors,
  });
}

export function usePlan(request: PlanRequest | null) {
  return useQuery({
    ...planOptions(request),
    enabled: request !== null,
    // Keep the last plan on screen while a new one loads, so the map never blanks out.
    placeholderData: keepPreviousData,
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

/**
 * The 48-hour forecast over the trip corridor. It waits for the plan (`ready`), whose
 * routes and checkpoint forecasts the server then reuses.
 */
export function useHeatmap(request: PlanRequest, ready: boolean) {
  return useQuery<HeatmapData>({
    queryKey: ["heatmap", request],
    queryFn: ({ signal }) =>
      api<HeatmapData>("/api/heatmap", { method: "POST", body: JSON.stringify(request), signal }),
    enabled: ready,
    staleTime: 10 * 60 * 1000,
    placeholderData: keepPreviousData, // no gap while the sampling changes
    retry: retryServerErrors,
  });
}

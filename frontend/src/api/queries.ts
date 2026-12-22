import { keepPreviousData, useQuery } from "@tanstack/react-query";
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
    enabled: enabled && query.length >= 2,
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

export function usePlan(request: PlanRequest | null) {
  return useQuery<Plan>({
    queryKey: ["plan", request],
    queryFn: ({ signal }) =>
      api<Plan>("/api/plan", { method: "POST", body: JSON.stringify(request), signal }),
    enabled: request !== null,
    staleTime: 5 * 60 * 1000,
    // Keep the last plan on screen while a new one loads, so the map never blanks out.
    placeholderData: keepPreviousData,
    retry: retryServerErrors,
  });
}

/**
 * The 48-hour forecast over the trip corridor. It waits for the plan (`ready`), whose
 * routes the server then reuses, and does not depend on the sampling interval.
 */
export function useHeatmap(request: PlanRequest, ready: boolean) {
  const { origin, destination, departure, load_lb } = request;
  return useQuery<HeatmapData>({
    queryKey: ["heatmap", { origin, destination, departure, load_lb }],
    queryFn: ({ signal }) =>
      api<HeatmapData>("/api/heatmap", { method: "POST", body: JSON.stringify(request), signal }),
    enabled: ready,
    staleTime: 10 * 60 * 1000,
    retry: retryServerErrors,
  });
}

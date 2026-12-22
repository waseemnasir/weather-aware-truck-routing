/** The shapes the Django API sends and receives (see backend/planner/api). */

import type { RiskLevel, SegmentLevel } from "../lib/risk";

export interface Place {
  label: string;
  lat: number;
  lon: number;
  kind: "city" | "address" | "street";
}

export interface TimezoneInfo {
  timezone: string; // IANA name, e.g. "America/Denver"
  abbreviation: string; // e.g. "MST"
  now: string;
}

export interface PlanRequest {
  origin: { lat: number; lon: number };
  destination: { lat: number; lon: number };
  departure: string; // ISO 8601 with a UTC offset
  load_lb: number;
  interval_miles: number;
}

export interface Weather {
  wind_mph: number;
  gust_mph: number | null;
  rain_in_hr: number;
  snow_in_hr: number;
}

export interface CheckpointRisk {
  level: RiskLevel;
  wind: RiskLevel;
  rain: RiskLevel;
  snow: RiskLevel;
  reasons: string[];
}

export interface Checkpoint {
  index: number;
  mile: number;
  lat: number;
  lon: number;
  eta: string; // ISO 8601, UTC
  timezone: string | null; // local time zone at the checkpoint
  weather: Weather | null; // null when the forecast does not reach the ETA
  risk: CheckpointRisk | null;
}

/** Points at one checkpoint of one route. */
export interface CheckpointRef {
  routeId: string;
  index: number;
}

export interface Segment {
  level: SegmentLevel;
  coordinates: [number, number][]; // [lon, lat]
}

export interface RoutePlan {
  id: string; // "A", "B", "C"
  rank: number;
  recommended: boolean;
  fastest: boolean;
  via: string[];
  distance_miles: number;
  duration_s: number;
  traffic_delay_s: number;
  arrival: string;
  risk: {
    miles: Record<RiskLevel, number>;
    unknown_miles: number;
    average: number | null;
    worst: RiskLevel | null;
  };
  segments: Segment[];
  checkpoints: Checkpoint[];
}

export type HeatmapMetric = "overall" | "wind" | "rain" | "snow";

/** Risk over the trip corridor, hour by hour after departure. */
export interface HeatmapData {
  departure: string; // hour 0
  hours: number; // the last hour, 48
  steps_per_level: number; // severities are whole numbers in 1/20 of a risk level
  cols: number; // the grid is square in Web Mercator; row 0 is the north
  rows: number;
  bounds: { west: number; south: number; east: number; north: number };
  cells: number[]; // row-major indices of the cells inside the corridor
  metrics: Record<HeatmapMetric, number[]>; // hour by hour, cell by cell; -1 = no forecast
}

export interface Plan {
  departure: string;
  load_lb: number;
  interval_miles: number;
  recommended_route: string;
  ranking: string[];
  reasons: string[];
  warnings: string[];
  routes: RoutePlan[];
}

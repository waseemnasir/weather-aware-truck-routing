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

/** The forecast over the trip corridor, hour by hour. */
export interface HeatmapData {
  departure: string;
  hours: number; // how long after departure it reaches: 48
  first_hour: string; // the clock hour the truck leaves in
  cell_deg: number; // spacing of the even points, in degrees of longitude
  bounds: { west: number; south: number; east: number; north: number };
  points: [number, number][]; // [lon, lat]: an even grid, then every checkpoint
  grid_points: number; // how many of the points are the grid
  // Hour by hour and point by point; -1 = no forecast.
  wind: number[]; // tenths of a mph, at the start of the hour
  rain: number[]; // hundredths of an inch, during the hour
  snow: number[];
  /** Severity (0-5, whole part = risk level) by reading, for this trip's load. */
  severity: { wind: number[]; rain: number[]; snow: number[] };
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

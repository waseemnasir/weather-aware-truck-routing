/** Risk levels as the API names them, with the labels and colours used everywhere. */

export const RISK_LEVELS = ["low", "moderate", "high", "severe", "no_travel"] as const;
export type RiskLevel = (typeof RISK_LEVELS)[number];
/** A stretch of road can also have no level, when the forecast does not reach it. */
export type SegmentLevel = RiskLevel | "unknown";

export const RISK_LABEL: Record<SegmentLevel, string> = {
  low: "Low",
  moderate: "Moderate",
  high: "High",
  severe: "Severe",
  no_travel: "No Travel",
  unknown: "No forecast",
};

export const RISK_COLOR: Record<SegmentLevel, string> = {
  low: "#16a34a",
  moderate: "#ca8a04",
  high: "#ea580c",
  severe: "#dc2626",
  no_travel: "#7e22ce",
  unknown: "#9ca3af",
};

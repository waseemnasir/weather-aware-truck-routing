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

/**
 * For fills: routes, dots, bars and the heatmap. Neighbouring levels were checked to stay
 * apart for colour-blind eyes; the level is always written out nearby as well.
 */
export const RISK_COLOR: Record<SegmentLevel, string> = {
  low: "#1fa463",
  moderate: "#eba90f",
  high: "#e95d0c",
  severe: "#b81031",
  no_travel: "#6b2bd0",
  unknown: "#98a39e",
};

/** The same colours, dark enough for small text. */
export const RISK_INK: Record<SegmentLevel, string> = {
  low: "#0c6b3c",
  moderate: "#845300",
  high: "#a13f06",
  severe: "#9d0d29",
  no_travel: "#5720b0",
  unknown: "#56625d",
};

import type { Checkpoint } from "../api/types";
import { formatClock } from "../lib/format";
import { RISK_COLOR, RISK_LABEL } from "../lib/risk";

const ESCAPES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

function escape(text: string): string {
  return text.replace(/[&<>"']/g, (char) => ESCAPES[char] ?? char);
}

/** The hover card for a checkpoint: where, when, the weather then, and its risk. */
export function checkpointPopupHtml(routeId: string, checkpoint: Checkpoint): string {
  const level = checkpoint.risk?.level ?? "unknown";
  const weather = checkpoint.weather;
  const conditions = weather
    ? `<div>Wind ${weather.wind_mph} mph${weather.gust_mph !== null ? `, gusts ${weather.gust_mph}` : ""}</div>
       <div>Rain ${weather.rain_in_hr.toFixed(2)} in/hr · Snow ${weather.snow_in_hr.toFixed(2)} in/hr</div>`
    : `<div>The forecast does not reach this ETA.</div>`;
  const reasons = checkpoint.risk?.reasons.length
    ? `<div class="popup-reasons">${checkpoint.risk.reasons.map(escape).join("<br>")}</div>`
    : "";
  return `
    <div class="popup-title">Route ${escape(routeId)} · mile ${Math.round(checkpoint.mile)}</div>
    <div>ETA ${escape(formatClock(checkpoint.eta, checkpoint.timezone))}</div>
    ${conditions}
    <div class="popup-level"><span style="background:${RISK_COLOR[level]}"></span>${RISK_LABEL[level]}</div>
    ${reasons}`;
}

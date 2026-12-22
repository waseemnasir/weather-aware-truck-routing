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

function reading(name: string, value: string, unit: string): string {
  return `<div><dt>${name}</dt><dd>${value}<small> ${unit}</small></dd></div>`;
}

/** The hover card for a checkpoint: where, when, the weather then, and its risk. */
export function checkpointPopupHtml(routeId: string, checkpoint: Checkpoint): string {
  const level = checkpoint.risk?.level ?? "unknown";
  const weather = checkpoint.weather;
  const conditions = weather
    ? `<dl class="popup-weather">
         ${reading("Wind", String(Math.round(weather.wind_mph)), "mph")}
         ${weather.gust_mph === null ? "" : reading("Gusts", String(Math.round(weather.gust_mph)), "mph")}
         ${reading("Rain", weather.rain_in_hr.toFixed(2), "in/hr")}
         ${reading("Snow", weather.snow_in_hr.toFixed(2), "in/hr")}
       </dl>`
    : `<p class="popup-note">The forecast does not reach this arrival time.</p>`;
  const reasons = checkpoint.risk?.reasons.length
    ? `<p class="popup-note">${checkpoint.risk.reasons.map(escape).join("<br>")}</p>`
    : "";
  return `
    <p class="popup-title">Mile ${Math.round(checkpoint.mile)}
      <span class="popup-level" style="--risk:${RISK_COLOR[level]}">${RISK_LABEL[level]}</span></p>
    <p class="popup-when">Route ${escape(routeId)} gets here ${escape(formatClock(checkpoint.eta, checkpoint.timezone))}</p>
    ${conditions}
    ${reasons}`;
}

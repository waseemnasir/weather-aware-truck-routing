/** Things that stand on the map as plain DOM: MapLibre moves the outer element, CSS the inner. */

import type { RoutePlan } from "../api/types";
import { formatDuration, formatMiles } from "../lib/format";
import { RISK_COLOR } from "../lib/risk";

function element(html: string): HTMLElement {
  const outer = document.createElement("div");
  outer.innerHTML = html;
  return outer;
}

export function pinElement(kind: "origin" | "destination"): HTMLElement {
  return element(
    kind === "origin"
      ? `<div class="pin-origin"></div>`
      : `<svg class="pin-destination" viewBox="0 0 30 38" aria-hidden="true">
           <path d="M15 1.5C7.5 1.5 1.5 7.4 1.5 14.7 1.5 24.5 15 36.5 15 36.5s13.5-12 13.5-21.8C28.5 7.4 22.5 1.5 15 1.5Z"/>
           <circle cx="15" cy="14.5" r="5"/>
           <path class="pin-check" d="m11 14.8 2.9 2.9 5.4-6"/>
         </svg>`,
  );
}

/** A truck seen from above, driving north until it is turned. */
export function truckElement(): HTMLElement {
  return element(
    `<div class="truck">
       <svg viewBox="0 0 24 58" aria-hidden="true">
         <rect x="3.5" y="18" width="17" height="38" rx="2.5" fill="#fff" stroke="#12201b" stroke-width="1.75"/>
         <path d="M8 24v26M12 24v26M16 24v26" stroke="#c9d1cc" stroke-width="1.25" stroke-linecap="round"/>
         <path d="M9 14h6v5H9z" fill="#12201b"/>
         <path d="M1.75 8.5h3M19.25 8.5h3" stroke="#12201b" stroke-width="2" stroke-linecap="round"/>
         <path d="M4.5 6.5a4.5 4.5 0 0 1 4.5-4.5h6a4.5 4.5 0 0 1 4.5 4.5V13a2 2 0 0 1-2 2h-11a2 2 0 0 1-2-2Z" fill="#006747" stroke="#12201b" stroke-width="1.75"/>
         <path d="M7 8.2c3-1.5 7-1.5 10 0l-.7 2.6H7.7Z" fill="#d8efe6"/>
       </svg>
     </div>`,
  );
}

export function routeLabelElement(route: RoutePlan, onClick: () => void): HTMLElement {
  const outer = document.createElement("div");
  const button = document.createElement("button");
  button.type = "button";
  button.className = "route-label";
  button.title = `Show route ${route.id}`;
  button.style.setProperty("--risk", RISK_COLOR[route.risk.worst ?? "unknown"]);
  button.innerHTML = `<b>${route.id}</b>${formatDuration(route.duration_s)}<span>${formatMiles(route.distance_miles)}</span>`;
  button.addEventListener("click", (event) => {
    event.stopPropagation(); // the map would take it for a click on whatever lies below
    onClick();
  });
  outer.append(button);
  return outer;
}

/** An empty place among the map's own buttons, for React to fill. */
export function cornerElement(): HTMLElement {
  const place = document.createElement("div");
  place.className = "maplibregl-ctrl map-button empty:hidden";
  return place;
}

export function exampleElement(name: string, onClick: () => void): HTMLElement {
  const outer = document.createElement("div");
  const button = document.createElement("button");
  button.type = "button";
  button.className = "example-label";
  button.textContent = name;
  button.addEventListener("click", onClick);
  outer.append(button);
  return outer;
}

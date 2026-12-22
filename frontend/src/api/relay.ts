/**
 * Weather from this browser, for a server that Open-Meteo refuses or does not answer.
 *
 * Open-Meteo counts its free calls per IP address, and a free host shares its address with
 * strangers. A browser has an address of its own, so the server names the requests it could
 * not make, and gets the answers with the next try (backend/planner/services/relay.py).
 */

import { ApiError, api } from "./client";
import type { PlanRequest } from "./types";

interface WeatherAnswer {
  url: string;
  body: unknown;
}

const WORTH_WAITING_S = 60; // the limit per minute, not those per hour and per day
const PATIENCE_MS = 15_000;

/** Posts a trip to the API, with weather from this browser if the server asks for it. */
export async function postTrip<T>(
  path: string,
  request: PlanRequest,
  signal: AbortSignal,
): Promise<T> {
  const post = (extra: { weather_answers?: WeatherAnswer[] } = {}) =>
    api<T>(path, { method: "POST", body: JSON.stringify({ ...request, ...extra }), signal });
  try {
    return await post();
  } catch (error) {
    return post({ weather_answers: await askInstead(error, signal) });
  }
}

/** Makes the requests that failed on the server. Throws `error` when that does not help. */
export async function askInstead(error: unknown, signal: AbortSignal): Promise<WeatherAnswer[]> {
  if (!(error instanceof ApiError) || error.weatherUrls.length === 0) throw error;
  return Promise.all(
    error.weatherUrls.map(async (url) => {
      const patience = AbortSignal.any([signal, AbortSignal.timeout(PATIENCE_MS)]);
      const response = await fetch(url, { signal: patience }).catch(() => null);
      const body: unknown = await response?.json().catch(() => null);
      if (response?.ok && body) return { url, body };
      if (response?.status !== 429) throw error;
      // This address has used up its free calls too.
      const { reason } = (body ?? {}) as { reason?: string };
      const waitS = Number(response.headers.get("Retry-After"));
      throw new ApiError(reason ? `Open-Meteo: ${reason}` : error.message, 429, {
        waitS: waitS > 0 && waitS <= WORTH_WAITING_S ? waitS : null,
      });
    }),
  );
}

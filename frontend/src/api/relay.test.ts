import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "./client";
import { postTrip } from "./relay";
import type { PlanRequest } from "./types";

const TRIP: PlanRequest = {
  origin: { lat: 39.74, lon: -104.99 },
  destination: { lat: 40.76, lon: -111.89 },
  departure: "2026-12-22T15:00:00Z",
  load_lb: 35_000,
  interval_miles: 25,
};
const WEATHER_URL = "https://api.open-meteo.com/v1/forecast?latitude=39.74";

const json = (body: unknown, status = 200, headers = {}) =>
  new Response(JSON.stringify(body), { status, headers });

/** Answers the API's first request with "weather needed", and Open-Meteo with `weather`. */
function refusedServer(weather: () => Response | Promise<Response>) {
  const sent: Record<string, unknown>[] = [];
  vi.stubGlobal("fetch", (url: string, init: RequestInit) => {
    if (url === WEATHER_URL) return Promise.resolve(weather());
    sent.push(JSON.parse(init.body as string) as Record<string, unknown>);
    const needed = { detail: "Open-Meteo: Daily limit exceeded.", weather_urls: [WEATHER_URL] };
    return Promise.resolve(sent.length === 1 ? json(needed, 503) : json({ ok: true }));
  });
  return sent;
}

const plan = () => postTrip("/api/plan", TRIP, new AbortController().signal);

async function failure(): Promise<ApiError> {
  const error: unknown = await plan().catch((reason: unknown) => reason);
  expect(error).toBeInstanceOf(ApiError);
  return error as ApiError;
}

afterEach(() => void vi.unstubAllGlobals());

describe("postTrip", () => {
  it("fetches the weather a refused server asks for, and tries again with it", async () => {
    const forecast = { hourly: { wind_speed_10m: [12] } };
    const sent = refusedServer(() => json(forecast));
    expect(await plan()).toEqual({ ok: true });
    expect(sent).toEqual([
      TRIP,
      { ...TRIP, weather_answers: [{ url: WEATHER_URL, body: forecast }] },
    ]);
  });

  it("names the wait when this browser is refused for a minute as well", async () => {
    refusedServer(() => json({ reason: "Minutely limit exceeded." }, 429, { "Retry-After": "37" }));
    const error = await failure();
    expect(error.message).toBe("Open-Meteo: Minutely limit exceeded.");
    expect(error.waitS).toBe(37);
  });

  it("does not wait for tomorrow", async () => {
    refusedServer(() => json({ reason: "Daily limit exceeded." }, 429, { "Retry-After": "42430" }));
    const error = await failure();
    expect(error.waitS).toBeNull();
    expect(error.mayPass).toBe(false);
  });

  it("keeps the server's message when the browser cannot reach the weather either", async () => {
    refusedServer(() => Promise.reject(new TypeError("Failed to fetch")));
    expect((await failure()).message).toBe("Open-Meteo: Daily limit exceeded.");
  });

  it("leaves other errors alone", async () => {
    vi.stubGlobal("fetch", () => Promise.resolve(json({ detail: "No truck route found" }, 422)));
    expect((await failure()).status).toBe(422);
  });
});

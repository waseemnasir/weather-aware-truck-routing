"""Open-Meteo forecast client: many places per request, fetched in parallel, cached.

API docs: https://open-meteo.com/en/docs
"""

from __future__ import annotations

import math
from collections.abc import Callable, Sequence
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime
from typing import Any

import requests
from django.core.cache import caches
from django.core.cache.backends.base import BaseCache

from planner.domain.geo import LatLon
from planner.domain.weather import HOUR_S, HourlyForecast
from planner.services.http import ThreadLocalSessions

FORECAST_URL = "https://api.open-meteo.com/v1/forecast"
HOURLY_FIELDS = ("wind_speed_10m", "wind_gusts_10m", "rain", "showers", "snowfall")
EXPECTED_UNITS = {
    "wind_speed_10m": "mp/h",
    "wind_gusts_10m": "mp/h",
    "rain": "inch",
    "showers": "inch",
    "snowfall": "inch",
}
PLACES_PER_REQUEST = 100  # keeps the URL short
MAX_FORECAST_HOURS = 16 * 24  # how far ahead Open-Meteo forecasts
CACHE_TTL_S = 60 * 60  # the forecast models for the US update once an hour
# (connect, read). Answers normally take about a second, but one now and then hangs for
# ten or more. Giving up early and asking again is much faster than waiting it out.
TIMEOUT_S = (4.0, 6.0)
COORD_DECIMALS = 2  # about 1 km; the forecast models themselves are 3-25 km grids


class WeatherError(Exception):
    """There is no forecast from Open-Meteo; the message is safe to show to users."""


class WeatherUnavailable(WeatherError):
    """Open-Meteo refuses this server, or does not answer it. `urls` would get the rest."""

    def __init__(self, reason: str, urls: Sequence[str]) -> None:
        super().__init__(reason)
        self.urls = tuple(urls)


def snap(place: LatLon) -> LatLon:
    """Rounds a place so nearby checkpoints share one forecast and one cache entry."""
    return LatLon(round(place.lat, COORD_DECIMALS), round(place.lon, COORD_DECIMALS))


class OpenMeteoClient:
    def __init__(
        self,
        *,
        cache: BaseCache | None = None,
        sessions: ThreadLocalSessions | None = None,
        timeout_s: tuple[float, float] = TIMEOUT_S,
        max_workers: int = 4,
        clock: Callable[[], datetime] | None = None,
    ) -> None:
        self._cache = cache if cache is not None else caches["default"]
        # One more try and no third: each one counts as a free call, and the browser is next.
        self._sessions = sessions or ThreadLocalSessions(retries=1)
        self._timeout_s = timeout_s
        self._pool = ThreadPoolExecutor(max_workers=max_workers, thread_name_prefix="open-meteo")
        self._clock = clock or (lambda: datetime.now(UTC))

    def hourly_forecasts(
        self, places: Sequence[LatLon], until: datetime
    ) -> list[HourlyForecast | None]:
        """Hourly forecasts from now through `until`, one per place, in the same order.

        A place gets None only when Open-Meteo has no data for it.
        """
        if until.tzinfo is None:
            raise ValueError("until must be timezone-aware")
        first_hour = int(self._clock().timestamp()) // HOUR_S * HOUR_S
        # Rain and snow are stamped at the end of their hour, so `until` needs the next hour.
        last_hour = math.ceil(until.timestamp() / HOUR_S) * HOUR_S + HOUR_S
        snapped = [snap(place) for place in places]
        keys = {place: _cache_key(place) for place in snapped}
        cached = self._cache.get_many(list(keys.values()))

        found: dict[LatLon, HourlyForecast] = {}
        missing: list[LatLon] = []
        for place, key in keys.items():
            forecast = cached.get(key)
            if forecast is not None and forecast.covers(first_hour, last_hour):
                found[place] = forecast
            else:
                missing.append(place)
        if missing:
            found.update(self._fetch(missing, hours_to_request(first_hour, last_hour)))
        return [found.get(place) for place in snapped]

    def _fetch(self, places: list[LatLon], forecast_hours: int) -> dict[LatLon, HourlyForecast]:
        def fetch_and_keep(chunk: list[LatLon]) -> dict[LatLon, HourlyForecast]:
            forecasts = dict(zip(chunk, self._fetch_chunk(chunk, forecast_hours), strict=True))
            # Cached at once: when another chunk fails, the next try needs only that one.
            self._cache.set_many(
                {_cache_key(place): forecast for place, forecast in forecasts.items()},
                timeout=CACHE_TTL_S,
            )
            return forecasts

        jobs = [
            self._pool.submit(fetch_and_keep, places[i : i + PLACES_PER_REQUEST])
            for i in range(0, len(places), PLACES_PER_REQUEST)
        ]
        found: dict[LatLon, HourlyForecast] = {}
        failed: list[WeatherUnavailable] = []
        for job in jobs:
            try:
                found.update(job.result())
            except WeatherUnavailable as exc:
                failed.append(exc)
        if failed:
            raise WeatherUnavailable(str(failed[0]), [url for exc in failed for url in exc.urls])
        return found

    def _fetch_chunk(self, places: list[LatLon], forecast_hours: int) -> list[HourlyForecast]:
        params = {
            "latitude": ",".join(f"{p.lat:.2f}" for p in places),
            "longitude": ",".join(f"{p.lon:.2f}" for p in places),
            "hourly": ",".join(HOURLY_FIELDS),
            "wind_speed_unit": "mph",
            "precipitation_unit": "inch",
            "timeformat": "unixtime",
            "timezone": "auto",
            "past_hours": 1,
            "forecast_hours": forecast_hours,
        }
        url = requests.Request("GET", FORECAST_URL, params=params).prepare().url
        try:
            response = self._sessions.get().get(url, timeout=self._timeout_s)
        except requests.RequestException as exc:
            raise WeatherUnavailable(
                f"Open-Meteo could not be reached ({exc.__class__.__name__})", [url]
            ) from exc
        if response.status_code == 429 or response.status_code >= 500:
            raise WeatherUnavailable(f"Open-Meteo: {_reason(response)}", [url])
        if response.status_code != 200:
            raise WeatherError(f"Open-Meteo error {response.status_code}: {_reason(response)}")
        return parse_answer(response.json(), len(places))


def hours_to_request(first_hour: int, last_hour: int) -> int:
    """Hours to ask for: whole days and at least two, so later requests can reuse the cache."""
    needed = (last_hour - first_hour) // HOUR_S + 1
    return min(MAX_FORECAST_HOURS, max(48, math.ceil(needed / 24) * 24))


def parse_answer(answer: Any, places: int) -> list[HourlyForecast]:
    """The forecasts in one answer: a list, or a single object when it is for one place."""
    items = answer if isinstance(answer, list) else [answer]
    if len(items) != places:
        raise WeatherError(f"Open-Meteo returned {len(items)} forecasts for {places} places")
    return [parse_forecast(item) for item in items]


def parse_forecast(item: dict[str, Any]) -> HourlyForecast:
    units = item.get("hourly_units", {})
    wrong = {
        field: units.get(field)
        for field, unit in EXPECTED_UNITS.items()
        if units.get(field) != unit
    }
    if wrong:
        raise WeatherError(f"Open-Meteo returned unexpected units: {wrong}")
    hourly = item["hourly"]
    return HourlyForecast(
        hours=tuple(int(t) for t in hourly["time"]),
        wind_mph=tuple(hourly["wind_speed_10m"]),
        gust_mph=tuple(hourly["wind_gusts_10m"]),
        rain_in=tuple(
            _add(rain, showers)
            for rain, showers in zip(hourly["rain"], hourly["showers"], strict=True)
        ),
        snow_in=tuple(hourly["snowfall"]),
        timezone=item.get("timezone", "UTC"),
        utc_offset_s=int(item.get("utc_offset_seconds", 0)),
    )


def _add(a: float | None, b: float | None) -> float | None:
    if a is None and b is None:
        return None
    return (a or 0.0) + (b or 0.0)


def _cache_key(place: LatLon) -> str:
    return f"open-meteo:{place.lat:.2f},{place.lon:.2f}"


def _reason(response: requests.Response) -> str:
    try:
        body = response.json()
    except ValueError:
        body = None
    return str(body.get("reason")) if isinstance(body, dict) else response.text[:200]

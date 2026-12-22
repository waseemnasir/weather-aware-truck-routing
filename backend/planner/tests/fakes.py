"""Offline stand-ins for TomTom and Open-Meteo, so tests are fast and repeatable."""

from __future__ import annotations

from collections.abc import Callable, Sequence
from datetime import UTC, datetime
from typing import Any

from planner.domain.alternatives import Box
from planner.domain.geo import METERS_PER_MILE, LatLon, Polyline
from planner.domain.route import RouteOption, TimeProfile
from planner.domain.weather import HOUR_S, HourlyForecast
from planner.services.tomtom import Place, RoutingError


def route_through(*stops: LatLon, mph: float = 55.0) -> RouteOption:
    """A route along straight lines between the stops, driven at a steady speed."""
    line = Polyline.from_points(stops)
    travel_time_s = line.length_m / (mph * METERS_PER_MILE) * 3600
    profile = TimeProfile.from_samples([], total_m=line.length_m, total_s=travel_time_s)
    return RouteOption(
        polyline=line, length_m=line.length_m, travel_time_s=travel_time_s, profile=profile
    )


# A shared scenario: the direct road runs through a gale; two longer detours stay calm.
ORIGIN, DESTINATION = LatLon(30.0, -100.0), LatLon(33.0, -100.0)
DIRECT = route_through(ORIGIN, DESTINATION)  # fastest, about 207 mi
EAST = route_through(ORIGIN, LatLon(31.5, -99.0), DESTINATION)
WEST = route_through(ORIGIN, LatLon(31.5, -101.2), DESTINATION)  # the longest


def gale_on_the_direct_road(place: LatLon) -> float:
    """50 mph between 31N and 32N on the direct road; 10 mph everywhere else."""
    return 50.0 if abs(place.lon + 100) < 0.2 and 31 <= place.lat <= 32 else 10.0


class FakeRouter:
    """Answers like TomTomRouter: `routes`, or `detour(boxes)` when there are areas to avoid."""

    def __init__(
        self,
        routes: Sequence[RouteOption],
        detour: Callable[[Sequence[Box]], RouteOption | None] | None = None,
    ) -> None:
        self.routes = list(routes)
        self.detour = detour
        self.error: Exception | None = None
        self.calls: list[dict[str, Any]] = []

    def truck_routes(
        self,
        origin: LatLon,
        destination: LatLon,
        *,
        departure: datetime,
        load_lb: float,
        max_alternatives: int = 2,
        avoid: Sequence[Box] = (),
    ) -> list[RouteOption]:
        self.calls.append(
            {"avoid": tuple(avoid), "max_alternatives": max_alternatives, "load_lb": load_lb}
        )
        if self.error is not None:
            raise self.error
        if avoid:
            route = self.detour(avoid) if self.detour else None
            if route is None:
                raise RoutingError("No truck route found between these places")
            return [route]
        return list(self.routes)


class FakeWeather:
    """The same weather every hour, starting an hour ago; `wind_at(place)` sets the wind."""

    def __init__(
        self,
        wind_at: Callable[[LatLon], float] = lambda place: 10.0,
        *,
        hours: int = 96,
        timezone: str = "America/Chicago",
    ) -> None:
        self.wind_at = wind_at
        self.hours = hours
        self.timezone = timezone
        self.first_hour = (int(datetime.now(UTC).timestamp()) // HOUR_S - 1) * HOUR_S

    def hourly_forecasts(
        self, places: Sequence[LatLon], until: datetime
    ) -> list[HourlyForecast | None]:
        hours = tuple(self.first_hour + i * HOUR_S for i in range(self.hours))
        dry = (0.0,) * self.hours
        return [
            HourlyForecast(
                hours=hours,
                wind_mph=(wind,) * self.hours,
                gust_mph=(wind + 5,) * self.hours,
                rain_in=dry,
                snow_in=dry,
                timezone=self.timezone,
            )
            for wind in (self.wind_at(place) for place in places)
        ]


def open_meteo_item(first_hour: int, hours: int, wind: float) -> dict[str, Any]:
    """What Open-Meteo answers for one place: the same drizzle and wind every hour."""
    return {
        "latitude": 0,
        "longitude": 0,
        "timezone": "America/Chicago",
        "utc_offset_seconds": -21_600,
        "hourly_units": {
            "time": "unixtime",
            "wind_speed_10m": "mp/h",
            "wind_gusts_10m": "mp/h",
            "rain": "inch",
            "showers": "inch",
            "snowfall": "inch",
        },
        "hourly": {
            "time": [first_hour + i * HOUR_S for i in range(hours)],
            "wind_speed_10m": [wind] * hours,
            "wind_gusts_10m": [wind + 8] * hours,
            "rain": [0.02] * hours,
            "showers": [0.01] * hours,
            "snowfall": [0.0] * hours,
        },
    }


class FakeGeocoder:
    def search(self, text: str, limit: int = 6) -> list[Place]:
        return [Place(label="Dallas, TX", position=LatLon(32.7767, -96.797), kind="city")]

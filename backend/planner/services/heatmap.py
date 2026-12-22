"""The weather heatmap: the forecast over the trip corridor for 48 hours after departure."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import UTC, datetime

from django.core.cache.backends.base import BaseCache

from planner.domain.corridor import CorridorGrid, corridor_grid, corridor_half_width_m
from planner.domain.geo import LatLon
from planner.domain.weather import HOUR_S
from planner.services.planning import (
    HEATMAP_SPAN,
    Trip,
    Weather,
    trip_checkpoints,
    trip_routes,
)
from planner.services.routing import Router


@dataclass(frozen=True)
class Heatmap:
    """Hourly weather at points over the corridor, from the hour the truck leaves in."""

    trip: Trip
    grid: CorridorGrid
    points: tuple[LatLon, ...]  # the grid, then every checkpoint of every route
    first_hour: datetime
    # hours[h][i]: (wind mph, rain in/hr, snow in/hr) at point i; None = no forecast.
    hours: tuple[tuple[tuple[float, float, float] | None, ...], ...]


def build_heatmap(
    trip: Trip, *, router: Router, weather: Weather, route_cache: BaseCache | None = None
) -> Heatmap:
    """The forecast for an even grid over the corridor and for the checkpoints themselves.

    A thunderstorm is often smaller than the grid's spacing. With the checkpoints among
    the points, the map always shows the weather that gave a checkpoint its risk level.
    """
    routes = trip_routes(trip, router, route_cache)
    half_width_m = corridor_half_width_m(max(route.length_m for route in routes))
    grid = corridor_grid([route.polyline for route in routes], half_width_m)
    # Every point of the map, and where its weather is taken from.
    places = {center: center for center in grid.centers}
    for checkpoints in trip_checkpoints(trip, routes):
        places |= {checkpoint.position: checkpoint.forecast_at for checkpoint in checkpoints}
    forecasts = weather.hourly_forecasts(list(places.values()), trip.departure + HEATMAP_SPAN)

    first = int(trip.departure.timestamp()) // HOUR_S * HOUR_S
    # The span plus one hour to interpolate the wind towards, plus the part hour at the start.
    count = int(HEATMAP_SPAN.total_seconds()) // HOUR_S + 2
    columns = [f.window(first, count) if f else [None] * count for f in forecasts]
    return Heatmap(
        trip=trip,
        grid=grid,
        points=tuple(places),
        first_hour=datetime.fromtimestamp(first, UTC),
        hours=tuple(zip(*columns, strict=True)),
    )

"""The weather heatmap: risk over the trip corridor, hour by hour after departure."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timedelta

from django.core.cache.backends.base import BaseCache

from planner.domain.corridor import CorridorGrid, corridor_grid, corridor_half_width_m
from planner.domain.risk import Severity, severity
from planner.domain.weather import HourlyForecast
from planner.services.planning import Trip, Weather, trip_routes
from planner.services.routing import Router

HEATMAP_HOURS = 48


@dataclass(frozen=True)
class Heatmap:
    departure: datetime
    grid: CorridorGrid
    # frames[h][i]: cell i, h hours after departure; None where there is no forecast.
    frames: tuple[tuple[Severity | None, ...], ...]


def build_heatmap(
    trip: Trip, *, router: Router, weather: Weather, route_cache: BaseCache | None = None
) -> Heatmap:
    """Weather over the corridor of the trip's routes, from departure to 48 hours later.

    Each frame uses the same sampling and the same rules as the checkpoints, so the
    colour under a checkpoint at its ETA agrees with the checkpoint's own risk.
    """
    routes = trip_routes(trip, router, route_cache)
    half_width_m = corridor_half_width_m(max(route.length_m for route in routes))
    grid = corridor_grid([route.polyline for route in routes], half_width_m)
    moments = [trip.departure + timedelta(hours=h) for h in range(HEATMAP_HOURS + 1)]
    forecasts = weather.hourly_forecasts(grid.centers, moments[-1])
    frames = tuple(
        tuple(_severity_at(forecast, moment, trip.load_lb) for forecast in forecasts)
        for moment in moments
    )
    return Heatmap(trip.departure, grid, frames)


def _severity_at(
    forecast: HourlyForecast | None, moment: datetime, load_lb: float
) -> Severity | None:
    conditions = forecast.conditions_at(moment) if forecast else None
    return severity(conditions, load_lb) if conditions else None

"""Plans a trip: routes, checkpoints, the weather at each ETA, risk, and the recommendation."""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Protocol

from django.core.cache.backends.base import BaseCache

from planner.domain.checkpoints import Checkpoint, place_checkpoints, share_forecasts
from planner.domain.geo import LatLon
from planner.domain.recommend import RouteSummary, rank, summarize, why_better
from planner.domain.risk import Conditions, RiskAssessment, RiskLevel, assess
from planner.domain.route import RouteOption
from planner.domain.weather import HourlyForecast
from planner.services.routing import WANTED_ROUTES, Router, find_routes

ROUTE_NAMES = "ABCDEFGH"
ROUTE_CACHE_TTL_S = 10 * 60
DEPARTURE_BUCKET_S = 15 * 60  # departures within the same quarter hour share routes
HEATMAP_SPAN = timedelta(hours=48)

# Open-Meteo's free tier answers for 600 places a minute, and the heatmap takes up to 200.
# A trip with more checkpoints than this shares forecasts between them. In practice those
# are trips of over 1,300 miles with a checkpoint every 10.
MAX_FORECAST_PLACES = 400
SHARED_FORECAST_MILES = 25


class Weather(Protocol):
    def hourly_forecasts(
        self, places: Sequence[LatLon], until: datetime
    ) -> list[HourlyForecast | None]: ...


@dataclass(frozen=True)
class Trip:
    origin: LatLon
    destination: LatLon
    departure: datetime  # timezone-aware
    load_lb: float
    interval_miles: float


@dataclass(frozen=True)
class CheckpointPlan:
    checkpoint: Checkpoint
    conditions: Conditions | None  # None when the forecast does not reach the ETA
    risk: RiskAssessment | None
    timezone: str | None  # local time zone at the checkpoint


@dataclass(frozen=True)
class RoutePlan:
    name: str  # "A", "B", "C": the order the routing provider offered them
    route: RouteOption
    checkpoints: tuple[CheckpointPlan, ...]
    summary: RouteSummary


@dataclass(frozen=True)
class TripPlan:
    trip: Trip
    routes: tuple[RoutePlan, ...]
    ranking: tuple[int, ...]  # indices into `routes`, best first
    reasons: tuple[str, ...]  # why the best route beats each of the others
    warnings: tuple[str, ...]

    @property
    def recommended(self) -> RoutePlan:
        return self.routes[self.ranking[0]]


def plan_trip(
    trip: Trip, *, router: Router, weather: Weather, route_cache: BaseCache | None = None
) -> TripPlan:
    routes = trip_routes(trip, router, route_cache)
    placed = trip_checkpoints(trip, routes)
    everything = [checkpoint for checkpoints in placed for checkpoint in checkpoints]
    # One batched weather lookup for every checkpoint of every route. It reaches as far as
    # the heatmap, which shows the same checkpoints and then finds them in the cache.
    until = max(trip.departure + HEATMAP_SPAN, *(c.eta for c in everything))
    forecasts = iter(weather.hourly_forecasts([c.forecast_at for c in everything], until))

    plans = []
    for name, route, checkpoints in zip(ROUTE_NAMES, routes, placed, strict=False):
        results = tuple(_assess(c, next(forecasts), trip.load_lb) for c in checkpoints)
        summary = summarize(
            [c.distance_m for c in checkpoints],
            [r.risk.level if r.risk else None for r in results],
            route.length_m,
            route.travel_time_s,
        )
        plans.append(RoutePlan(name, route, results, summary))

    ranking = rank([plan.summary for plan in plans])
    best = plans[ranking[0]]
    reasons = tuple(
        f"vs Route {plans[i].name}: {why_better(best.summary, plans[i].summary)}"
        for i in ranking[1:]
    )
    return TripPlan(trip, tuple(plans), tuple(ranking), reasons, _warnings(plans))


def trip_checkpoints(trip: Trip, routes: Sequence[RouteOption]) -> list[list[Checkpoint]]:
    """The checkpoints of every route, and where the weather of each is taken from."""
    placed = [place_checkpoints(route, trip.departure, trip.interval_miles) for route in routes]
    if sum(map(len, placed)) <= MAX_FORECAST_PLACES or trip.interval_miles >= SHARED_FORECAST_MILES:
        return placed
    return [
        share_forecasts(route, checkpoints, SHARED_FORECAST_MILES)
        for route, checkpoints in zip(routes, placed, strict=True)
    ]


def trip_routes(trip: Trip, router: Router, cache: BaseCache | None) -> list[RouteOption]:
    """Routes for the trip, reused for a few minutes: the heatmap and a change of
    sampling interval need the same routes and should not cost another routing call."""
    o, d = trip.origin, trip.destination
    key = (
        f"routes:{o.lat:.4f},{o.lon:.4f}:{d.lat:.4f},{d.lon:.4f}:"
        f"{int(trip.departure.timestamp()) // DEPARTURE_BUCKET_S}:{round(trip.load_lb)}"
    )
    if cache is not None and (cached := cache.get(key)) is not None:
        return cached
    routes = find_routes(
        router, trip.origin, trip.destination, departure=trip.departure, load_lb=trip.load_lb
    )
    if cache is not None:
        cache.set(key, routes, ROUTE_CACHE_TTL_S)
    return routes


def _assess(
    checkpoint: Checkpoint, forecast: HourlyForecast | None, load_lb: float
) -> CheckpointPlan:
    conditions = forecast.conditions_at(checkpoint.eta) if forecast else None
    risk = assess(conditions, load_lb) if conditions else None
    return CheckpointPlan(checkpoint, conditions, risk, forecast.timezone if forecast else None)


def _warnings(plans: Sequence[RoutePlan]) -> tuple[str, ...]:
    warnings = []
    if len(plans) < WANTED_ROUTES:
        noun = "route" if len(plans) == 1 else "routes"
        warnings.append(f"Only {len(plans)} distinct truck {noun} found for this trip.")
    if all(plan.summary.miles(RiskLevel.NO_TRAVEL) > 0 for plan in plans):
        warnings.append(
            "Every route meets No-Travel conditions at this departure time. Consider leaving later."
        )
    if any(c.checkpoint.forecast_at != c.checkpoint.position for p in plans for c in p.checkpoints):
        warnings.append(
            f"On a trip this long, each checkpoint shows the weather of the nearest"
            f" {SHARED_FORECAST_MILES}-mile point."
        )
    if any(plan.summary.unknown_miles > 0 for plan in plans):
        warnings.append(
            "The forecast does not reach part of this trip; those stretches have no risk level."
        )
    return tuple(warnings)

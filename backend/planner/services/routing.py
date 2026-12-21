"""Three distinct truck routes for a trip, topping up TomTom's alternatives when needed."""

from __future__ import annotations

from collections.abc import Sequence
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime
from typing import Protocol

from planner.domain.alternatives import Corridor, corridor_cells, detour_points, shared_share
from planner.domain.geo import LatLon
from planner.domain.route import RouteOption
from planner.services.tomtom import RoutingError

WANTED_ROUTES = 3
MAX_SHARED = 0.8  # a route sharing 80% of its corridor with another is the same route
MAX_DETOUR_TIME = 1.5  # a detour slower than 1.5x the fastest route is not a real option


class Router(Protocol):
    def truck_routes(
        self,
        origin: LatLon,
        destination: LatLon,
        *,
        departure: datetime,
        load_lb: float,
        max_alternatives: int = 2,
        via: Sequence[LatLon] = (),
    ) -> list[RouteOption]: ...


def find_routes(
    router: Router,
    origin: LatLon,
    destination: LatLon,
    *,
    departure: datetime,
    load_lb: float,
    wanted: int = WANTED_ROUTES,
) -> list[RouteOption]:
    """TomTom's routes first; if it offers fewer than `wanted` distinct ones, route
    through points beside the trip to find more. Fewer come back only when no
    distinct, reasonable detour exists."""
    offered = router.truck_routes(
        origin, destination, departure=departure, load_lb=load_lb, max_alternatives=wanted - 1
    )
    chosen: list[RouteOption] = []
    corridors: list[Corridor] = []

    def add_if_distinct(route: RouteOption) -> None:
        cells = corridor_cells(route.polyline)
        if all(shared_share(cells, other) < MAX_SHARED for other in corridors):
            chosen.append(route)
            corridors.append(cells)

    for route in offered:
        if len(chosen) < wanted:
            add_if_distinct(route)
    if len(chosen) >= wanted:
        return chosen

    fastest_s = min(route.travel_time_s for route in offered)
    vias = detour_points(origin, destination)
    with ThreadPoolExecutor(max_workers=max(1, len(vias))) as pool:
        detours = list(
            pool.map(
                lambda via: _route_via(router, origin, destination, via, departure, load_lb), vias
            )
        )
    for detour in detours:
        if len(chosen) >= wanted:
            break
        if detour is not None and detour.travel_time_s <= MAX_DETOUR_TIME * fastest_s:
            add_if_distinct(detour)
    return chosen


def _route_via(
    router: Router,
    origin: LatLon,
    destination: LatLon,
    via: LatLon,
    departure: datetime,
    load_lb: float,
) -> RouteOption | None:
    try:
        routes = router.truck_routes(
            origin, destination, departure=departure, load_lb=load_lb, via=[via]
        )
    except RoutingError:
        return None  # e.g. the detour point is far from any road
    return routes[0] if routes else None

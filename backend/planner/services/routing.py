"""Three distinct truck routes for a trip, topping up TomTom's alternatives when needed."""

from __future__ import annotations

from collections.abc import Sequence
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime
from typing import Protocol

from planner.domain.alternatives import Box, Corridor, corridor_cells, middle_box, shared_share
from planner.domain.geo import LatLon, haversine_m
from planner.domain.route import RouteOption
from planner.services.tomtom import RoutingError

WANTED_ROUTES = 3
MAX_SHARED = 0.8  # a route sharing 80% of its corridor with another is the same route
MAX_DETOUR_TIME = 1.5  # a detour slower than 1.5x the fastest route is not a real option
# How large an area to keep off, as a share of the straight-line distance. The small one finds
# the nearest other road; the larger one a really different way, when there is nothing near.
BOX_SHARES = (0.1, 0.2)
MAX_BOX_M = 150_000  # TomTom takes up to 160 km


class Router(Protocol):
    def truck_routes(
        self,
        origin: LatLon,
        destination: LatLon,
        *,
        departure: datetime,
        load_lb: float,
        max_alternatives: int = 2,
        avoid: Sequence[Box] = (),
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
    """TomTom's routes first. If it offers fewer than `wanted` distinct ones, ask for the
    fastest route that keeps off the middle of those already found, until there are enough.
    Fewer come back only when no distinct, reasonable detour exists."""
    offered = router.truck_routes(
        origin, destination, departure=departure, load_lb=load_lb, max_alternatives=wanted - 1
    )
    longest_s = MAX_DETOUR_TIME * min(route.travel_time_s for route in offered)
    straight_m = haversine_m(origin, destination)
    chosen: list[RouteOption] = []
    corridors: list[Corridor] = []

    def choose(route: RouteOption) -> None:
        chosen.append(route)
        corridors.append(corridor_cells(route.polyline))

    def is_distinct(route: RouteOption) -> bool:
        cells = corridor_cells(route.polyline)
        return all(shared_share(cells, other) < MAX_SHARED for other in corridors)

    def detour(box_share: float) -> RouteOption | None:
        side_m = min(MAX_BOX_M, box_share * straight_m)
        boxes = [middle_box(route.polyline, side_m) for route in chosen]
        try:
            found = router.truck_routes(
                origin, destination, departure=departure, load_lb=load_lb, avoid=boxes
            )
        except RoutingError:
            return None  # e.g. there is no way around the area
        return found[0]

    for route in offered:
        if len(chosen) < wanted and is_distinct(route):
            choose(route)

    with ThreadPoolExecutor(max_workers=len(BOX_SHARES)) as pool:
        while len(chosen) < wanted:
            detours = [
                route
                for route in pool.map(detour, BOX_SHARES)
                if route and route.travel_time_s <= longest_s and is_distinct(route)
            ]
            if not detours:
                break
            choose(min(detours, key=lambda route: route.travel_time_s))
    return chosen

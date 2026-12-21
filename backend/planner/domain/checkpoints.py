"""Weather checkpoints every N miles along a route, with the truck's ETA at each one."""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
from datetime import datetime, timedelta

from planner.domain.geo import METERS_PER_MILE, LatLon
from planner.domain.route import RouteOption

SAMPLING_INTERVALS_MILES = (10, 25, 50)


@dataclass(frozen=True)
class Checkpoint:
    index: int
    distance_m: float  # from the origin, measured like the provider's route length
    position: LatLon
    eta: datetime  # when the truck gets there (timezone-aware)

    @property
    def miles(self) -> float:
        return self.distance_m / METERS_PER_MILE


def checkpoint_distances_m(route_length_m: float, interval_miles: float) -> list[float]:
    """0, N, 2N, ... miles along the route, then the destination."""
    if interval_miles <= 0:
        raise ValueError("interval_miles must be positive")
    step = interval_miles * METERS_PER_MILE
    marks: list[float] = []
    k = 0
    while k * step < route_length_m - 1e-6:
        marks.append(k * step)
        k += 1
    marks.append(max(route_length_m, 0.0))
    return marks


def place_checkpoints(
    route: RouteOption, departure: datetime, interval_miles: float
) -> list[Checkpoint]:
    """Checkpoints every `interval_miles` of route distance, with ETAs from `departure`.

    Distances follow the provider's route length. The drawn line is usually a
    little shorter or longer than that, so positions are found by scaling onto it.
    """
    if departure.tzinfo is None:
        raise ValueError("departure must be timezone-aware")
    scale = route.polyline.length_m / route.length_m if route.length_m > 0 else 0.0
    return [
        Checkpoint(
            index=i,
            distance_m=distance,
            position=route.polyline.point_at(distance * scale),
            eta=departure + timedelta(seconds=route.profile.elapsed_at(distance)),
        )
        for i, distance in enumerate(checkpoint_distances_m(route.length_m, interval_miles))
    ]


def checkpoint_spans_m(
    distances_m: Sequence[float], route_length_m: float
) -> list[tuple[float, float]]:
    """The stretch of road each checkpoint speaks for: halfway to each neighbour.

    The spans cover the route end to end without overlapping, so miles counted
    by risk level always add up to the route length.
    """
    last = len(distances_m) - 1
    return [
        (
            0.0 if i == 0 else (distances_m[i - 1] + distance) / 2,
            route_length_m if i == last else (distance + distances_m[i + 1]) / 2,
        )
        for i, distance in enumerate(distances_m)
    ]

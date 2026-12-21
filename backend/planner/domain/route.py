"""A route offered by the routing provider, and its distance-to-time profile."""

from __future__ import annotations

from bisect import bisect_right
from collections.abc import Iterable
from dataclasses import dataclass

from planner.domain.geo import Polyline


@dataclass(frozen=True)
class TimeProfile:
    """Elapsed driving time as a piecewise-linear function of distance along the route.

    The routing provider gives the distance and the travel time to every
    maneuver, so slow city stretches and fast highway stretches each keep their
    own speed. One average speed for the whole trip would put the truck too
    early in town and too late on the interstate.
    """

    distances_m: tuple[float, ...]
    elapsed_s: tuple[float, ...]

    @classmethod
    def from_samples(
        cls, samples: Iterable[tuple[float, float]], total_m: float, total_s: float
    ) -> TimeProfile:
        """Builds a profile from (distance, elapsed time) samples and the route totals.

        Samples are clamped to the route, sorted and made monotonic, so the
        profile stays valid if the provider repeats or reorders points.
        """
        total_m, total_s = float(total_m), float(total_s)
        if total_m < 0 or total_s < 0:
            raise ValueError("route totals must not be negative")
        clamped = sorted(
            (min(max(float(d), 0.0), total_m), min(max(float(t), 0.0), total_s)) for d, t in samples
        )
        distances, elapsed = [0.0], [0.0]
        for d, t in [*clamped, (total_m, total_s)]:
            t = max(t, elapsed[-1])
            if d > distances[-1]:
                distances.append(d)
                elapsed.append(t)
            else:  # same distance as the previous sample: keep the later time
                elapsed[-1] = t
        return cls(tuple(distances), tuple(elapsed))

    def elapsed_at(self, distance_m: float) -> float:
        """Seconds of driving from the start to `distance_m`, clamped to the route."""
        d, t = self.distances_m, self.elapsed_s
        if distance_m <= d[0]:
            return t[0]
        if distance_m >= d[-1]:
            return t[-1]
        i = bisect_right(d, distance_m)
        share = (distance_m - d[i - 1]) / (d[i] - d[i - 1])
        return t[i - 1] + (t[i] - t[i - 1]) * share


@dataclass(frozen=True)
class RouteOption:
    """One route the routing provider offered."""

    polyline: Polyline
    length_m: float  # the provider's length; the drawn line can differ slightly
    travel_time_s: float
    profile: TimeProfile
    traffic_delay_s: float = 0.0
    main_roads: tuple[str, ...] = ()  # e.g. ("I-35", "I-44"), longest stretch first

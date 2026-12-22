"""Route risk summaries and the recommendation: which route to drive, and why."""

from __future__ import annotations

import math
from collections.abc import Sequence
from dataclasses import dataclass, field

from planner.domain.checkpoints import checkpoint_spans_m
from planner.domain.geo import METERS_PER_MILE
from planner.domain.risk import RiskLevel


@dataclass(frozen=True)
class RouteSummary:
    """Miles of a route at each risk level, and its driving time."""

    travel_time_s: float
    miles_by_level: dict[RiskLevel, float] = field(default_factory=dict)
    unknown_miles: float = 0.0  # stretches the forecast does not reach

    def miles(self, level: RiskLevel) -> float:
        return self.miles_by_level.get(level, 0.0)

    @property
    def known_miles(self) -> float:
        return sum(self.miles_by_level.values())

    @property
    def average_risk(self) -> float | None:
        """Mile-weighted average of the 0-4 risk scores; None when nothing is known."""
        known = self.known_miles
        if known <= 0:
            return None
        return sum(level * miles for level, miles in self.miles_by_level.items()) / known

    @property
    def worst_level(self) -> RiskLevel | None:
        levels = [level for level, miles in self.miles_by_level.items() if miles > 0]
        return max(levels) if levels else None


def summarize(
    distances_m: Sequence[float],
    levels: Sequence[RiskLevel | None],
    route_length_m: float,
    travel_time_s: float,
) -> RouteSummary:
    """Adds up the miles each checkpoint speaks for, by its level (None: no forecast)."""
    miles = dict.fromkeys(RiskLevel, 0.0)
    unknown = 0.0
    spans = checkpoint_spans_m(distances_m, route_length_m)
    for (start, end), level in zip(spans, levels, strict=True):
        span_miles = (end - start) / METERS_PER_MILE
        if level is None:
            unknown += span_miles
        else:
            miles[level] += span_miles
    return RouteSummary(travel_time_s=travel_time_s, miles_by_level=miles, unknown_miles=unknown)


def ranking_key(summary: RouteSummary) -> tuple[float, float, float, float, float]:
    """The brief's order: fewest Severe miles, fewest High miles, lowest average risk,
    then shortest travel time.

    No-Travel miles come first, so a route the rules close is never preferred to
    an open one. Miles are compared to 0.1 mi and averages to 0.01, so rounding
    noise cannot outweigh a real difference in travel time.
    """
    average = summary.average_risk
    return (
        round(summary.miles(RiskLevel.NO_TRAVEL), 1),
        round(summary.miles(RiskLevel.SEVERE), 1),
        round(summary.miles(RiskLevel.HIGH), 1),
        round(float(RiskLevel.NO_TRAVEL) if average is None else average, 2),
        summary.travel_time_s,
    )


def rank(summaries: Sequence[RouteSummary]) -> list[int]:
    """Route indices, best first; full ties keep the provider's order."""
    return sorted(range(len(summaries)), key=lambda i: ranking_key(summaries[i]))


_MILE_CRITERIA = ("No-Travel", "Severe", "High-risk")


def why_better(best: RouteSummary, other: RouteSummary) -> str:
    """The first rule that puts `best` ahead of `other`, as a short phrase."""
    pairs = zip(ranking_key(best), ranking_key(other), strict=True)
    for index, (mine, theirs) in enumerate(pairs):
        if mine == theirs:
            continue
        if index < len(_MILE_CRITERIA):
            # In whole miles, like the app shows them, unless only the tenths differ.
            whole = [math.floor(miles + 0.5) for miles in (mine, theirs)]
            if whole[0] != whole[1]:
                mine, theirs = whole
            return (
                f"{_miles(theirs - mine)} fewer {_MILE_CRITERIA[index]} miles "
                f"({_miles(mine)} vs {_miles(theirs)})"
            )
        if index == len(_MILE_CRITERIA):
            return f"lower average risk ({mine:.2f} vs {theirs:.2f})"
        return f"same risk, {format_duration(theirs - mine)} faster"
    return "same risk and travel time"


def format_duration(seconds: float) -> str:
    minutes = round(seconds / 60)
    if minutes < 1:
        return "under a minute"
    hours, minutes = divmod(minutes, 60)
    return f"{hours}h {minutes:02d}m" if hours else f"{minutes} min"


def _miles(value: float) -> str:
    return f"{value:,.1f}".removesuffix(".0")

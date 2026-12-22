"""Weather risk for a truck at one checkpoint, using the rules from the brief.

Bands are half-open, so a reading on an edge belongs to the higher band: 25 mph
is Moderate and 0.25 in/hr of rain is High. The brief writes the rain and snow
"No Travel" bands as strictly above the top of Severe (">1.00", ">3.0"), so
exactly 1.00 in/hr of rain is still Severe, while wind is No Travel from 55 mph.
"""

from __future__ import annotations

from dataclasses import dataclass
from enum import IntEnum


class RiskLevel(IntEnum):
    """Risk levels in order; the value is the 0-4 score used for averages."""

    LOW = 0
    MODERATE = 1
    HIGH = 2
    SEVERE = 3
    NO_TRAVEL = 4

    @property
    def label(self) -> str:
        return self.name.replace("_", " ").title()

    @property
    def slug(self) -> str:
        return self.name.lower()


@dataclass(frozen=True)
class Bands:
    """Where the Moderate, High, Severe and No Travel bands start for one condition."""

    moderate: float
    high: float
    severe: float
    no_travel: float
    no_travel_includes_edge: bool

    def classify(self, value: float) -> RiskLevel:
        if value > self.no_travel or (self.no_travel_includes_edge and value == self.no_travel):
            return RiskLevel.NO_TRAVEL
        if value >= self.severe:
            return RiskLevel.SEVERE
        if value >= self.high:
            return RiskLevel.HIGH
        if value >= self.moderate:
            return RiskLevel.MODERATE
        return RiskLevel.LOW

    def severity(self, value: float) -> float:
        """`value` on a continuous 0-5 scale whose whole part is its risk level.

        30 mph of wind is halfway through Moderate, so 1.5. The heatmap blends
        colours along this scale without moving the edges between levels.
        """
        level = self.classify(value)
        edges = (0.0, self.moderate, self.high, self.severe, self.no_travel)
        start = edges[level]
        # No Travel has no upper edge; scale it like the Severe band below it.
        width = (
            self.no_travel - self.severe
            if level is RiskLevel.NO_TRAVEL
            else edges[level + 1] - start
        )
        return level + min(_JUST_BELOW_ONE, max(0.0, value - start) / width)


_JUST_BELOW_ONE = 0.999  # keeps a value at the very top of a band inside that band


# The table from the brief.
WIND_MPH = Bands(moderate=25, high=35, severe=45, no_travel=55, no_travel_includes_edge=True)
RAIN_IN_PER_HR = Bands(
    moderate=0.10, high=0.25, severe=0.50, no_travel=1.00, no_travel_includes_edge=False
)
SNOW_IN_PER_HR = Bands(
    moderate=0.5, high=1.0, severe=2.0, no_travel=3.0, no_travel_includes_edge=False
)

# The load rules from the brief. ">= 55 mph is No Travel for any load" is already
# part of the wind table above.
NO_TRAVEL_LOAD_LB = 30_000  # wind 45-54 mph with more than 30,000 lb: No Travel
SEVERE_LOAD_LB = 40_000  # wind 35-44 mph with more than 40,000 lb: Severe


def wind_level_for_load(wind_level: RiskLevel, load_lb: float) -> RiskLevel:
    """Raises the wind level for heavy loads, as the load rules say."""
    if wind_level is RiskLevel.SEVERE and load_lb > NO_TRAVEL_LOAD_LB:
        return RiskLevel.NO_TRAVEL
    if wind_level is RiskLevel.HIGH and load_lb > SEVERE_LOAD_LB:
        return RiskLevel.SEVERE
    return wind_level


@dataclass(frozen=True)
class Conditions:
    """Weather the truck meets at a checkpoint."""

    wind_mph: float
    rain_in_hr: float
    snow_in_hr: float
    gust_mph: float | None = None  # shown to the driver; the rules use sustained wind


@dataclass(frozen=True)
class RiskAssessment:
    level: RiskLevel  # the worst of wind, rain and snow
    wind: RiskLevel  # after the load rules
    rain: RiskLevel
    snow: RiskLevel
    reasons: tuple[str, ...]  # what set the level; empty when it is Low


def assess(conditions: Conditions, load_lb: float) -> RiskAssessment:
    """Classifies one checkpoint: each condition on its own, then the worst one wins."""
    base_wind = WIND_MPH.classify(conditions.wind_mph)
    wind = wind_level_for_load(base_wind, load_lb)
    rain = RAIN_IN_PER_HR.classify(conditions.rain_in_hr)
    snow = SNOW_IN_PER_HR.classify(conditions.snow_in_hr)
    level = max(wind, rain, snow)

    reasons: list[str] = []
    if level > RiskLevel.LOW:
        if wind == level:
            load_note = f" with a {load_lb:,.0f} lb load" if wind != base_wind else ""
            reasons.append(f"Wind {conditions.wind_mph:g} mph{load_note} ({level.label})")
        if rain == level:
            reasons.append(f"Rain {conditions.rain_in_hr:.2f} in/hr ({level.label})")
        if snow == level:
            reasons.append(f"Snow {conditions.snow_in_hr:.2f} in/hr ({level.label})")
    return RiskAssessment(level=level, wind=wind, rain=rain, snow=snow, reasons=tuple(reasons))


@dataclass(frozen=True)
class Severity:
    """The same risk as `assess`, on the continuous 0-5 scale the heatmap draws."""

    wind: float  # after the load rules
    rain: float
    snow: float

    @property
    def overall(self) -> float:
        return max(self.wind, self.rain, self.snow)


def severity(conditions: Conditions, load_lb: float) -> Severity:
    base_wind = WIND_MPH.classify(conditions.wind_mph)
    raised_by = wind_level_for_load(base_wind, load_lb) - base_wind
    return Severity(
        wind=WIND_MPH.severity(conditions.wind_mph) + raised_by,
        rain=RAIN_IN_PER_HR.severity(conditions.rain_in_hr),
        snow=SNOW_IN_PER_HR.severity(conditions.snow_in_hr),
    )

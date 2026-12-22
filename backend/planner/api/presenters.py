"""Turns plans into the JSON the frontend draws."""

from __future__ import annotations

import math
from datetime import UTC, datetime, timedelta
from typing import Any

from planner.domain.checkpoints import checkpoint_spans_m
from planner.domain.geo import METERS_PER_MILE, Polyline, simplify
from planner.domain.risk import Conditions, RiskLevel, severity
from planner.services.heatmap import Heatmap
from planner.services.planning import HEATMAP_SPAN, CheckpointPlan, RoutePlan, TripPlan
from planner.services.tomtom import Place

COORD_DECIMALS = 5  # about 1 m
NO_FORECAST = -1


def iso(moment: datetime) -> str:
    return moment.astimezone(UTC).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def place_json(place: Place) -> dict[str, Any]:
    return {
        "label": place.label,
        "lat": place.position.lat,
        "lon": place.position.lon,
        "kind": place.kind,
    }


def plan_json(plan: TripPlan) -> dict[str, Any]:
    fastest = min(plan.routes, key=lambda route_plan: route_plan.route.travel_time_s)
    recommended = plan.recommended
    rank_of = {index: position + 1 for position, index in enumerate(plan.ranking)}
    return {
        "departure": iso(plan.trip.departure),
        "load_lb": plan.trip.load_lb,
        "interval_miles": plan.trip.interval_miles,
        "recommended_route": recommended.name,
        "ranking": [plan.routes[index].name for index in plan.ranking],
        "reasons": list(plan.reasons),
        "warnings": list(plan.warnings),
        "routes": [
            route_json(
                route_plan,
                plan.trip.departure,
                rank=rank_of[index],
                recommended=route_plan is recommended,
                fastest=route_plan is fastest,
            )
            for index, route_plan in enumerate(plan.routes)
        ],
    }


def route_json(
    route_plan: RoutePlan, departure: datetime, *, rank: int, recommended: bool, fastest: bool
) -> dict[str, Any]:
    route, summary = route_plan.route, route_plan.summary
    average, worst = summary.average_risk, summary.worst_level
    return {
        "id": route_plan.name,
        "rank": rank,
        "recommended": recommended,
        "fastest": fastest,
        "via": list(route.main_roads),
        "distance_miles": round(route.length_m / METERS_PER_MILE, 1),
        "duration_s": round(route.travel_time_s),
        "traffic_delay_s": round(route.traffic_delay_s),
        "arrival": iso(departure + timedelta(seconds=route.travel_time_s)),
        "risk": {
            "miles": {level.slug: round(summary.miles(level), 1) for level in RiskLevel},
            "unknown_miles": round(summary.unknown_miles, 1),
            "average": None if average is None else round(average, 2),
            "worst": None if worst is None else worst.slug,
        },
        "segments": segments_json(route_plan),
        "checkpoints": [checkpoint_json(item) for item in route_plan.checkpoints],
    }


def drawing_tolerance_m(length_m: float) -> float:
    """How far the drawn line may stray: 10 m on short trips, up to 80 m on long ones."""
    return min(80.0, max(10.0, length_m / 20_000))


def segments_json(route_plan: RoutePlan) -> list[dict[str, Any]]:
    """The route line cut where the risk level changes: one piece per run of a level."""
    route = route_plan.route
    line = Polyline.from_points(
        simplify(route.polyline.points, drawing_tolerance_m(route.length_m))
    )
    scale = line.length_m / route.length_m if route.length_m > 0 else 0.0
    distances = [item.checkpoint.distance_m for item in route_plan.checkpoints]
    levels = [item.risk.level.slug if item.risk else "unknown" for item in route_plan.checkpoints]

    runs: list[list[Any]] = []  # [level, start_m, end_m]
    for (start, end), level in zip(
        checkpoint_spans_m(distances, route.length_m), levels, strict=True
    ):
        if runs and runs[-1][0] == level:
            runs[-1][2] = end
        else:
            runs.append([level, start, end])
    return [
        {
            "level": level,
            "coordinates": [
                [round(point.lon, COORD_DECIMALS), round(point.lat, COORD_DECIMALS)]
                for point in line.slice(start * scale, end * scale)
            ],
        }
        for level, start, end in runs
        if end > start
    ]


def checkpoint_json(item: CheckpointPlan) -> dict[str, Any]:
    checkpoint, conditions, risk = item.checkpoint, item.conditions, item.risk
    return {
        "index": checkpoint.index,
        "mile": round(checkpoint.miles, 1),
        "lat": round(checkpoint.position.lat, COORD_DECIMALS),
        "lon": round(checkpoint.position.lon, COORD_DECIMALS),
        "eta": iso(checkpoint.eta),
        "timezone": item.timezone,
        "weather": None
        if conditions is None
        else {
            "wind_mph": conditions.wind_mph,
            "gust_mph": conditions.gust_mph,
            "rain_in_hr": conditions.rain_in_hr,
            "snow_in_hr": conditions.snow_in_hr,
        },
        "risk": None
        if risk is None
        else {
            "level": risk.level.slug,
            "wind": risk.wind.slug,
            "rain": risk.rain.slug,
            "snow": risk.snow.slug,
            "reasons": list(risk.reasons),
        },
    }


def heatmap_json(heatmap: Heatmap) -> dict[str, Any]:
    """The whole forecast in one answer, so moving the time slider needs no more requests.

    `wind`, `rain` and `snow` are flat lists, hour by hour and point by point, of whole
    numbers: tenths of a mph and hundredths of an inch per hour. `severity` translates
    each of those numbers into risk for this trip's load, so the rules stay on the server.
    """
    values: dict[str, list[int]] = {"wind": [], "rain": [], "snow": []}
    for hour in heatmap.hours:
        for reading in hour:
            wind, rain, snow = reading or (None, None, None)
            values["wind"].append(NO_FORECAST if wind is None else round(wind * 10))
            values["rain"].append(NO_FORECAST if rain is None else round(rain * 100))
            values["snow"].append(NO_FORECAST if snow is None else round(snow * 100))
    northwest, southeast = heatmap.grid.northwest, heatmap.grid.southeast
    return {
        "departure": iso(heatmap.trip.departure),
        "hours": int(HEATMAP_SPAN.total_seconds() // 3600),
        "first_hour": iso(heatmap.first_hour),
        "cell_deg": heatmap.grid.cell_deg,
        "bounds": {
            "west": northwest.lon,
            "north": northwest.lat,
            "east": southeast.lon,
            "south": southeast.lat,
        },
        "grid_points": len(heatmap.grid.centers),
        "points": [
            [round(p.lon, COORD_DECIMALS), round(p.lat, COORD_DECIMALS)] for p in heatmap.points
        ],
        **values,
        "severity": severity_tables(heatmap.trip.load_lb),
    }


def severity_tables(load_lb: float) -> dict[str, list[float]]:
    """Severity (0-5, whole part = risk level) by reading; the last entry covers all above it."""

    def table(readings: list[Conditions], condition: str) -> list[float]:
        # Rounded down, so a reading at the top of a level never shows as the next one.
        severities = (getattr(severity(reading, load_lb), condition) for reading in readings)
        return [math.floor(value * 100) / 100 for value in severities]

    return {
        "wind": table([Conditions(i / 10, 0, 0) for i in range(801)], "wind"),
        "rain": table([Conditions(0, i / 100, 0) for i in range(201)], "rain"),
        "snow": table([Conditions(0, 0, i / 100) for i in range(501)], "snow"),
    }

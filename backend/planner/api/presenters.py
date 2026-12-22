"""Turns plans into the JSON the frontend draws."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from typing import Any

from planner.domain.checkpoints import checkpoint_spans_m
from planner.domain.geo import METERS_PER_MILE, Polyline, simplify
from planner.domain.risk import RiskLevel
from planner.services.heatmap import HEATMAP_HOURS, Heatmap
from planner.services.planning import CheckpointPlan, RoutePlan, TripPlan
from planner.services.tomtom import Place

COORD_DECIMALS = 5  # about 1 m
SEVERITY_STEPS = 20  # severities travel as whole numbers: 1.55 becomes 31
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

    `metrics` holds one flat list per layer, hour by hour and cell by cell, in
    1/SEVERITY_STEPS of a risk level. Severities are rounded down, so the whole
    part always is the risk level.
    """
    grid = heatmap.grid
    metrics: dict[str, list[int]] = {"overall": [], "wind": [], "rain": [], "snow": []}
    for frame in heatmap.frames:
        for cell in frame:
            for name, values in metrics.items():
                values.append(int(getattr(cell, name) * SEVERITY_STEPS) if cell else NO_FORECAST)
    return {
        "departure": iso(heatmap.departure),
        "hours": HEATMAP_HOURS,
        "steps_per_level": SEVERITY_STEPS,
        "cols": grid.cols,
        "rows": grid.rows,
        "bounds": {
            "west": grid.northwest.lon,
            "north": grid.northwest.lat,
            "east": grid.southeast.lon,
            "south": grid.southeast.lat,
        },
        "cells": list(grid.cells),
        "metrics": metrics,
    }

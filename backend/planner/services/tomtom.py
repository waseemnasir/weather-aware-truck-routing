"""TomTom Routing API client: truck routes, with alternatives.

API docs: https://developer.tomtom.com/routing-api/documentation/routing/calculate-route
"""

from __future__ import annotations

import logging
from collections.abc import Callable, Sequence
from datetime import UTC, datetime, timedelta
from typing import Any

import requests

from planner.domain.geo import LatLon, Polyline
from planner.domain.route import RouteOption, TimeProfile
from planner.services.http import ThreadLocalSessions

logger = logging.getLogger(__name__)

ROUTE_URL = "https://api.tomtom.com/routing/1/calculateRoute/{locations}/json"
KG_PER_LB = 0.45359237
# The driver enters the load; routing needs the whole vehicle. 35,000 lb is a
# typical empty tractor with a 53 ft trailer.
TRUCK_TARE_LB = 35_000
TRUCK_MAX_SPEED_KMH = 105  # about 65 mph, a common fleet speed limiter
# A departure this close to now is sent as "now"; TomTom rejects times in the past.
NOW_TOLERANCE = timedelta(minutes=1)
MAIN_ROAD_MIN_SHARE = 0.05  # roads under 5% of the trip are left out of the "via" label


class RoutingError(Exception):
    """TomTom could not produce routes; the message is safe to show to users."""

    def __init__(self, message: str, status: int | None = None) -> None:
        super().__init__(message)
        self.status = status


class TomTomRouter:
    def __init__(
        self,
        api_key: str,
        *,
        sessions: ThreadLocalSessions | None = None,
        timeout_s: float = 30.0,
        clock: Callable[[], datetime] | None = None,
    ) -> None:
        if not api_key:
            raise RoutingError("TomTom API key is missing (set TOMTOM_API_KEY)")
        self._api_key = api_key
        self._sessions = sessions or ThreadLocalSessions()
        self._timeout_s = timeout_s
        self._clock = clock or (lambda: datetime.now(UTC))

    def truck_routes(
        self,
        origin: LatLon,
        destination: LatLon,
        *,
        departure: datetime,
        load_lb: float,
        max_alternatives: int = 2,
        via: Sequence[LatLon] = (),
    ) -> list[RouteOption]:
        """The fastest truck route plus up to `max_alternatives` alternatives.

        TomTom offers alternatives only between two points, so a request with
        `via` points returns a single route.
        """
        stops = (origin, *via, destination)
        locations = ":".join(f"{stop.lat:.6f},{stop.lon:.6f}" for stop in stops)
        params: dict[str, Any] = {
            "key": self._api_key,
            "travelMode": "truck",
            "vehicleCommercial": "true",
            "vehicleWeight": round((TRUCK_TARE_LB + load_lb) * KG_PER_LB),
            "vehicleMaxSpeed": TRUCK_MAX_SPEED_KMH,
            "routeType": "fastest",
            "traffic": "true",
            "departAt": self._depart_at(departure),
            "maxAlternatives": 0 if via else max_alternatives,
            "instructionsType": "coded",
        }
        try:
            response = self._sessions.get().get(
                ROUTE_URL.format(locations=locations), params=params, timeout=self._timeout_s
            )
        except requests.RequestException as exc:
            raise RoutingError(f"TomTom could not be reached ({exc.__class__.__name__})") from exc
        if response.status_code != 200:
            raise _error(response)
        routes = [parse_route(item) for item in response.json().get("routes", [])]
        if not routes:
            raise RoutingError("No truck route found between these places")
        return routes

    def _depart_at(self, departure: datetime) -> str:
        if departure.tzinfo is None:
            raise ValueError("departure must be timezone-aware")
        if departure - self._clock() <= NOW_TOLERANCE:
            return "now"
        return departure.astimezone(UTC).replace(microsecond=0).isoformat()


def parse_route(item: dict[str, Any]) -> RouteOption:
    summary = item["summary"]
    length_m = float(summary["lengthInMeters"])
    travel_time_s = float(summary["travelTimeInSeconds"])
    points = [
        (point["latitude"], point["longitude"])
        for leg in item.get("legs", [])
        for point in leg.get("points", [])
    ]
    if len(points) < 2:
        raise RoutingError("TomTom returned a route without geometry")
    instructions = item.get("guidance", {}).get("instructions", [])
    timing = [
        (step["routeOffsetInMeters"], step["travelTimeInSeconds"])
        for step in instructions
        if "routeOffsetInMeters" in step and "travelTimeInSeconds" in step
    ]
    return RouteOption(
        polyline=Polyline.from_points(points),
        length_m=length_m,
        travel_time_s=travel_time_s,
        profile=TimeProfile.from_samples(timing, total_m=length_m, total_s=travel_time_s),
        traffic_delay_s=float(summary.get("trafficDelayInSeconds", 0)),
        main_roads=main_roads(instructions, length_m),
    )


def main_roads(
    instructions: Sequence[dict[str, Any]], length_m: float, limit: int = 3
) -> tuple[str, ...]:
    """Road numbers the route spends the most distance on, longest first (e.g. I-35, I-44)."""
    distance_by_road: dict[str, float] = {}
    following_steps = [*instructions[1:], None]
    for step, following in zip(instructions, following_steps, strict=True):
        roads = step.get("roadNumbers") or ()
        if not roads:
            continue
        end = following.get("routeOffsetInMeters", length_m) if following else length_m
        distance = max(0.0, end - step.get("routeOffsetInMeters", 0))
        distance_by_road[roads[0]] = distance_by_road.get(roads[0], 0.0) + distance
    ranked = sorted(distance_by_road.items(), key=lambda item: item[1], reverse=True)
    return tuple(
        road for road, distance in ranked[:limit] if distance >= MAIN_ROAD_MIN_SHARE * length_m
    )


def _error(response: requests.Response) -> RoutingError:
    status = response.status_code
    if status in (401, 403):
        return RoutingError("TomTom rejected the API key (check TOMTOM_API_KEY)", status)
    if status == 429:
        return RoutingError("TomTom rate limit reached; try again in a minute", status)
    try:
        body = response.json()
    except ValueError:
        body = None
    body = body if isinstance(body, dict) else {}
    detail = body.get("detailedError") or body.get("error") or {}
    code = str(detail.get("code") or "")
    message = str(detail.get("message") or detail.get("description") or "")
    if "NO_ROUTE_FOUND" in code + message or "MAP_MATCHING_FAILURE" in code:
        return RoutingError("No truck route found between these places", status)
    logger.warning("TomTom error %s: %s %s", status, code, message)
    return RoutingError(f"TomTom error {status}: {message or code or 'no details'}", status)

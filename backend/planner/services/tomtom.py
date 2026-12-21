"""TomTom clients: truck routing with alternatives, and place search for the trip form.

Routing:   https://docs.tomtom.com/routing-api/documentation/routing/calculate-route
Geocoding: https://docs.tomtom.com/search-api/documentation/geocoding-service/geocode
"""

from __future__ import annotations

import hashlib
import logging
from collections.abc import Callable, Iterable, Sequence
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Any
from urllib.parse import quote

import requests
from django.core.cache import caches
from django.core.cache.backends.base import BaseCache

from planner.domain.geo import LatLon, Polyline
from planner.domain.route import RouteOption, TimeProfile
from planner.services.http import ThreadLocalSessions

logger = logging.getLogger(__name__)

ROUTE_URL = "https://api.tomtom.com/routing/1/calculateRoute/{locations}/json"
# The Geocoding API (20,000 free requests a month) rather than Fuzzy Search (2,500):
# the form only needs cities and addresses, and it asks as the user types.
GEOCODE_URL = "https://api.tomtom.com/search/2/geocode/{query}.json"
SEARCH_COUNTRIES = "US,CA"
GEOCODE_CACHE_TTL_S = 24 * 3600

KG_PER_LB = 0.45359237
# The driver enters the load; routing needs the whole vehicle. 35,000 lb is a
# typical empty tractor with a 53 ft trailer.
TRUCK_TARE_LB = 35_000
TRUCK_MAX_SPEED_KMH = 105  # about 65 mph, a common fleet speed limiter
# A departure this close to now is sent as "now"; TomTom rejects times in the past.
NOW_TOLERANCE = timedelta(minutes=1)
MAIN_ROAD_MIN_SHARE = 0.05  # roads under 5% of the trip are left out of the "via" label

_PLACE_KINDS = {
    "Geography": "city",
    "Point Address": "address",
    "Address Range": "address",
    "Street": "street",
    "Cross Street": "street",
}


class RoutingError(Exception):
    """TomTom could not answer; the message is safe to show to users."""

    def __init__(self, message: str, status: int | None = None) -> None:
        super().__init__(message)
        self.status = status


class NoRouteFound(RoutingError):
    """TomTom answered, but no truck route joins the two places."""


@dataclass(frozen=True)
class Place:
    label: str
    position: LatLon
    kind: str  # city, address or street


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
            raise NoRouteFound("No truck route found between these places")
        return routes

    def _depart_at(self, departure: datetime) -> str:
        if departure.tzinfo is None:
            raise ValueError("departure must be timezone-aware")
        if departure - self._clock() <= NOW_TOLERANCE:
            return "now"
        return departure.astimezone(UTC).replace(microsecond=0).isoformat()


class TomTomGeocoder:
    """Place suggestions for the origin and destination boxes (US and Canada)."""

    def __init__(
        self,
        api_key: str,
        *,
        sessions: ThreadLocalSessions | None = None,
        cache: BaseCache | None = None,
        timeout_s: float = 10.0,
    ) -> None:
        if not api_key:
            raise RoutingError("TomTom API key is missing (set TOMTOM_API_KEY)")
        self._api_key = api_key
        self._sessions = sessions or ThreadLocalSessions()
        self._cache = cache if cache is not None else caches["default"]
        self._timeout_s = timeout_s

    def search(self, text: str, limit: int = 6) -> list[Place]:
        """Places matching what the user has typed so far, best match first."""
        query = " ".join(text.split())
        if len(query) < 2:
            return []
        digest = hashlib.sha1(f"{limit}:{query.lower()}".encode()).hexdigest()
        cache_key = f"geocode:{digest}"
        cached = self._cache.get(cache_key)
        if cached is not None:
            return cached
        params = {
            "key": self._api_key,
            "typeahead": "true",
            "limit": limit,
            "countrySet": SEARCH_COUNTRIES,
            "language": "en-US",
        }
        try:
            response = self._sessions.get().get(
                GEOCODE_URL.format(query=quote(query, safe="")),
                params=params,
                timeout=self._timeout_s,
            )
        except requests.RequestException as exc:
            raise RoutingError(f"TomTom could not be reached ({exc.__class__.__name__})") from exc
        if response.status_code != 200:
            raise _error(response)
        places = _unique(parse_place(item) for item in response.json().get("results", []))
        self._cache.set(cache_key, places, GEOCODE_CACHE_TTL_S)
        return places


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


def parse_place(item: dict[str, Any]) -> Place:
    address = item.get("address", {})
    position = item["position"]
    return Place(
        label=address.get("freeformAddress") or address.get("municipality") or "",
        position=LatLon(position["lat"], position["lon"]),
        kind=_PLACE_KINDS.get(item.get("type", ""), "address"),
    )


def _unique(places: Iterable[Place]) -> list[Place]:
    seen: set[str] = set()
    unique = []
    for place in places:
        if place.label and place.label not in seen:
            seen.add(place.label)
            unique.append(place)
    return unique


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
        return NoRouteFound("No truck route found between these places", status)
    logger.warning("TomTom error %s: %s %s", status, code, message)
    return RoutingError(f"TomTom error {status}: {message or code or 'no details'}", status)

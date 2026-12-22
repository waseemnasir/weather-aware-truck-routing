"""TomTom clients: truck routing with alternatives, and place search for the trip form.

Routing:   https://docs.tomtom.com/routing-api/documentation/routing/calculate-route
Search:    https://docs.tomtom.com/search-api/documentation/search-service/fuzzy-search
"""

from __future__ import annotations

import hashlib
import logging
import re
from collections.abc import Callable, Iterable, Sequence
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Any
from urllib.parse import quote

import requests
from django.core.cache import caches
from django.core.cache.backends.base import BaseCache

from planner.domain.alternatives import Box
from planner.domain.geo import METERS_PER_MILE, LatLon, Polyline, haversine_m
from planner.domain.route import RouteOption, TimeProfile
from planner.services.http import ThreadLocalSessions

logger = logging.getLogger(__name__)

ROUTE_URL = "https://api.tomtom.com/routing/1/calculateRoute/{locations}/json"
# Fuzzy Search understands half-typed names ("denv" is Denver) but is free for only 2,500
# requests a month. The Geocoding API wants whole names and allows 20,000: the fallback.
SEARCH_URL = "https://api.tomtom.com/search/2/search/{query}.json"
GEOCODE_URL = "https://api.tomtom.com/search/2/geocode/{query}.json"
SEARCH_COUNTRIES = "US,CA"
MIN_QUERY_LENGTH = 3
GEOCODE_CACHE_TTL_S = 24 * 3600

CONNECT_TIMEOUT_S = 4.0

KG_PER_LB = 0.45359237
# The driver enters the load; routing needs the whole vehicle. 35,000 lb is a
# typical empty tractor with a 53 ft trailer.
TRUCK_TARE_LB = 35_000
TRUCK_MAX_SPEED_KMH = 105  # about 65 mph, a common fleet speed limiter
# A departure this close to now is sent as "now"; TomTom rejects times in the past.
NOW_TOLERANCE = timedelta(minutes=1)
MAIN_ROAD_MIN_SHARE = 0.05  # roads under 5% of the trip are left out of the "via" label
_COMPASS_SUFFIX = re.compile(r" (?:N|S|E|W|NE|NW|SE|SW)$")  # "I-80 W" is I-80
_STATE_AND_CODE = re.compile(r",? ([A-Z]{2})(?: [0-9A-Z][0-9A-Z -]*)?$")  # ", TX 75093"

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
        clock: Callable[[], datetime] | None = None,
    ) -> None:
        if not api_key:
            raise RoutingError("TomTom API key is missing (set TOMTOM_API_KEY)")
        self._api_key = api_key
        self._sessions = sessions or ThreadLocalSessions(retry_429=True)
        self._clock = clock or (lambda: datetime.now(UTC))

    def truck_routes(
        self,
        origin: LatLon,
        destination: LatLon,
        *,
        departure: datetime,
        load_lb: float,
        max_alternatives: int = 2,
        avoid: Sequence[Box] = (),
    ) -> list[RouteOption]:
        """The fastest truck route plus up to `max_alternatives` alternatives, or only the
        fastest one that keeps off the areas to `avoid`."""
        locations = ":".join(f"{stop.lat:.6f},{stop.lon:.6f}" for stop in (origin, destination))
        params: dict[str, Any] = {
            "key": self._api_key,
            "travelMode": "truck",
            "vehicleCommercial": "true",
            "vehicleWeight": round((TRUCK_TARE_LB + load_lb) * KG_PER_LB),
            "vehicleMaxSpeed": TRUCK_MAX_SPEED_KMH,
            "routeType": "fastest",
            "traffic": "true",
            "departAt": self._depart_at(departure),
            "maxAlternatives": 0 if avoid else max_alternatives,
            "instructionsType": "coded",  # for the road numbers
            "extendedRouteRepresentation": ["distance", "travelTime"],  # for the timing
        }
        try:
            response = self._sessions.get().request(
                "POST" if avoid else "GET",  # areas do not fit in the address
                ROUTE_URL.format(locations=locations),
                params=params,
                json={"avoidAreas": {"rectangles": [_rectangle(box) for box in avoid]}}
                if avoid
                else None,
                timeout=(CONNECT_TIMEOUT_S, _patience_s(origin, destination)),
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
        if len(query) < MIN_QUERY_LENGTH:
            return []
        digest = hashlib.sha1(f"{limit}:{query.lower()}".encode()).hexdigest()
        cache_key = f"geocode:{digest}"
        cached = self._cache.get(cache_key)
        if cached is not None:
            return cached
        try:
            places = self._ask(SEARCH_URL, query, limit, idxSet="Geo,PAD,Addr,Str")
        except RoutingError as exc:
            logger.warning("Fuzzy Search failed (%s); using the Geocoding API", exc)
            places = self._ask(GEOCODE_URL, query, limit)
        self._cache.set(cache_key, places, GEOCODE_CACHE_TTL_S)
        return places

    def _ask(self, url: str, query: str, limit: int, **extra: str) -> list[Place]:
        params = {
            "key": self._api_key,
            "typeahead": "true",
            "limit": limit,
            "countrySet": SEARCH_COUNTRIES,
            "language": "en-US",
            **extra,
        }
        try:
            response = self._sessions.get().get(
                url.format(query=quote(query, safe="")), params=params, timeout=self._timeout_s
            )
        except requests.RequestException as exc:
            raise RoutingError(f"TomTom could not be reached ({exc.__class__.__name__})") from exc
        if response.status_code != 200:
            raise _error(response)
        return _unique(parse_place(item) for item in response.json().get("results", []))


def _patience_s(origin: LatLon, destination: LatLon) -> float:
    """How long TomTom may take to start its answer before it is asked again.

    It thinks for about 2 seconds about a trip of 400 miles, and for 12 from coast to coast.
    With one limit for both, a request that gets lost would hold up a short trip for as long
    as the longest trip may take.
    """
    return 6.0 + 8.0 * haversine_m(origin, destination) / (1000 * METERS_PER_MILE)


def _rectangle(box: Box) -> dict[str, dict[str, float]]:
    southwest, northeast = box
    return {
        "southWestCorner": {"latitude": southwest.lat, "longitude": southwest.lon},
        "northEastCorner": {"latitude": northeast.lat, "longitude": northeast.lon},
    }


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
        (step["distanceInMeters"], step["travelTimeInSeconds"])
        for step in item.get("progress", [])
        if "distanceInMeters" in step and "travelTimeInSeconds" in step
    ] or [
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
    instructions: Sequence[dict[str, Any]], length_m: float, limit: int = 4
) -> tuple[str, ...]:
    """The road numbers that cover most of the route, in driving order (e.g. I-44, I-55)."""
    distance_by_road: dict[str, float] = {}  # in the order the truck first meets them
    following_steps = [*instructions[1:], None]
    for step, following in zip(instructions, following_steps, strict=True):
        roads = step.get("roadNumbers") or ()
        if not roads:
            continue
        road = _COMPASS_SUFFIX.sub("", roads[0])
        end = following.get("routeOffsetInMeters", length_m) if following else length_m
        distance = max(0.0, end - step.get("routeOffsetInMeters", 0))
        distance_by_road[road] = distance_by_road.get(road, 0.0) + distance
    longest = sorted(distance_by_road, key=distance_by_road.__getitem__, reverse=True)[:limit]
    return tuple(
        road
        for road, distance in distance_by_road.items()
        if road in longest and distance >= MAIN_ROAD_MIN_SHARE * length_m
    )


def parse_place(item: dict[str, Any]) -> Place:
    address = item.get("address", {})
    position = item["position"]
    return Place(
        label=_short_address(address.get("freeformAddress") or address.get("municipality") or ""),
        position=LatLon(position["lat"], position["lon"]),
        kind=_PLACE_KINDS.get(item.get("type", ""), "address"),
    )


def _short_address(address: str) -> str:
    """Street, town and state: "Main Street, Markham ON L3S 0B5" is "Main Street, Markham, ON"."""
    return _STATE_AND_CODE.sub(r", \1", address)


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

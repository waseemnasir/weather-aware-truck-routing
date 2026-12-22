"""HTTP endpoints."""

from __future__ import annotations

from collections.abc import Iterator
from contextlib import contextmanager
from datetime import UTC, datetime, timedelta, tzinfo
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from django.core.cache import caches
from django.utils import timezone
from rest_framework.decorators import api_view
from rest_framework.exceptions import APIException
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView

from planner.api.presenters import heatmap_json, place_json, plan_json
from planner.api.serializers import PlanRequestSerializer, PointSerializer
from planner.domain.geo import LatLon
from planner.services import providers
from planner.services.heatmap import build_heatmap
from planner.services.openmeteo import WeatherError
from planner.services.planning import plan_trip
from planner.services.tomtom import NoRouteFound, RoutingError

MAX_QUERY_LENGTH = 100


class ProviderUnavailable(APIException):
    status_code = 502
    default_detail = "A data provider did not answer; please try again."
    default_code = "provider_unavailable"


class NoRoute(APIException):
    status_code = 422
    default_detail = "No truck route found between these places."
    default_code = "no_route"


@contextmanager
def provider_errors() -> Iterator[None]:
    """Turns TomTom and Open-Meteo failures into API errors with a readable `detail`."""
    try:
        yield
    except NoRouteFound as exc:
        raise NoRoute(str(exc)) from exc
    except (RoutingError, WeatherError) as exc:
        raise ProviderUnavailable(str(exc)) from exc


@api_view(["GET"])
def health(request: Request) -> Response:
    """Liveness check; the frontend also calls it on load to wake a sleeping server."""
    return Response({"status": "ok"})


class GeocodeView(APIView):
    """Place suggestions as the user types: GET /api/geocode?q=dall"""

    throttle_scope = "geocode"

    def get(self, request: Request) -> Response:
        query = request.query_params.get("q", "").strip()[:MAX_QUERY_LENGTH]
        if len(query) < 2:
            return Response({"results": []})
        with provider_errors():
            places = providers.geocoder().search(query)
        return Response({"results": [place_json(place) for place in places]})


class TimezoneView(APIView):
    """The time zone at a place, so departure can be entered in the origin's local
    time: GET /api/timezone?lat=32.78&lon=-96.80"""

    throttle_scope = "geocode"

    def get(self, request: Request) -> Response:
        serializer = PointSerializer(data=request.query_params)
        serializer.is_valid(raise_exception=True)
        place = LatLon(serializer.validated_data["lat"], serializer.validated_data["lon"])
        with provider_errors():
            # Open-Meteo reports each place's time zone, and this warms the weather cache.
            (forecast,) = providers.weather_client().hourly_forecasts(
                [place], timezone.now() + timedelta(hours=1)
            )
        name = forecast.timezone if forecast else "UTC"
        now = datetime.now(_zone(name))
        return Response(
            {
                "timezone": name,
                "abbreviation": now.tzname(),
                "now": now.isoformat(timespec="minutes"),
            }
        )


class PlanView(APIView):
    """Routes, the risk at every checkpoint's ETA, and the recommendation: POST /api/plan"""

    throttle_scope = "plan"

    def post(self, request: Request) -> Response:
        serializer = PlanRequestSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        with provider_errors():
            plan = plan_trip(
                serializer.trip(),
                router=providers.router(),
                weather=providers.weather_client(),
                route_cache=caches["routes"],
            )
        return Response(plan_json(plan))


class HeatmapView(APIView):
    """Risk over the trip corridor for 0-48 h after departure: POST /api/heatmap

    Takes the same body as /api/plan and reuses the routes that call found.
    """

    throttle_scope = "heatmap"

    def post(self, request: Request) -> Response:
        serializer = PlanRequestSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        with provider_errors():
            heatmap = build_heatmap(
                serializer.trip(),
                router=providers.router(),
                weather=providers.weather_client(),
                route_cache=caches["routes"],
            )
        return Response(heatmap_json(heatmap))


def _zone(name: str) -> tzinfo:
    try:
        return ZoneInfo(name)
    except (ZoneInfoNotFoundError, ValueError):
        return UTC

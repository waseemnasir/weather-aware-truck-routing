"""HTTP endpoints."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta, tzinfo
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from django.core.cache import caches
from django.utils import timezone
from rest_framework.decorators import api_view
from rest_framework.exceptions import APIException
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView

from planner.api.presenters import place_json, plan_json
from planner.api.serializers import PlanRequestSerializer, PointSerializer
from planner.domain.geo import LatLon
from planner.services import providers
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
        try:
            places = providers.geocoder().search(query)
        except RoutingError as exc:
            raise ProviderUnavailable(str(exc)) from exc
        return Response({"results": [place_json(place) for place in places]})


class TimezoneView(APIView):
    """The time zone at a place, so departure can be entered in the origin's local
    time: GET /api/timezone?lat=32.78&lon=-96.80"""

    throttle_scope = "geocode"

    def get(self, request: Request) -> Response:
        serializer = PointSerializer(data=request.query_params)
        serializer.is_valid(raise_exception=True)
        place = LatLon(serializer.validated_data["lat"], serializer.validated_data["lon"])
        try:
            # Open-Meteo reports each place's time zone, and this warms the weather cache.
            (forecast,) = providers.weather_client().hourly_forecasts(
                [place], timezone.now() + timedelta(hours=1)
            )
        except WeatherError as exc:
            raise ProviderUnavailable(str(exc)) from exc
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
        try:
            plan = plan_trip(
                serializer.trip(),
                router=providers.router(),
                weather=providers.weather_client(),
                route_cache=caches["routes"],
            )
        except NoRouteFound as exc:
            raise NoRoute(str(exc)) from exc
        except (RoutingError, WeatherError) as exc:
            raise ProviderUnavailable(str(exc)) from exc
        return Response(plan_json(plan))


def _zone(name: str) -> tzinfo:
    try:
        return ZoneInfo(name)
    except (ZoneInfoNotFoundError, ValueError):
        return UTC

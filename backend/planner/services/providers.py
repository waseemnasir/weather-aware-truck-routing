"""Provider clients, built once per process and shared by every request."""

from __future__ import annotations

from functools import cache

from django.conf import settings

from planner.services.openmeteo import OpenMeteoClient
from planner.services.tomtom import TomTomGeocoder, TomTomRouter


@cache
def weather_client() -> OpenMeteoClient:
    return OpenMeteoClient()


def router() -> TomTomRouter:
    """Raises RoutingError when no TomTom key is configured."""
    return _router(settings.TOMTOM_API_KEY)


def geocoder() -> TomTomGeocoder:
    """Raises RoutingError when no TomTom key is configured."""
    return _geocoder(settings.TOMTOM_API_KEY)


@cache
def _router(api_key: str) -> TomTomRouter:
    return TomTomRouter(api_key)


@cache
def _geocoder(api_key: str) -> TomTomGeocoder:
    return TomTomGeocoder(api_key)

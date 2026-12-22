"""Request validation."""

from __future__ import annotations

from datetime import datetime, timedelta
from typing import Any, ClassVar

from django.utils import timezone
from django.utils.dateparse import parse_datetime
from rest_framework import serializers

from planner.domain.checkpoints import SAMPLING_INTERVALS_MILES
from planner.domain.geo import METERS_PER_MILE, LatLon, haversine_m
from planner.domain.weather import HourlyForecast
from planner.services.openmeteo import WeatherError
from planner.services.planning import Trip
from planner.services.relay import read_relayed

MAX_LOAD_LB = 80_000
# A form left open for a few minutes still means "leave now".
DEPARTURE_GRACE = timedelta(minutes=15)
# The trip and the 48-hour heatmap must both stay inside the 16-day forecast.
MAX_DEPARTURE_AHEAD = timedelta(days=7)


class PointSerializer(serializers.Serializer):
    lat = serializers.FloatField(min_value=-90, max_value=90)
    lon = serializers.FloatField(min_value=-180, max_value=180)


class OffsetDateTimeField(serializers.DateTimeField):
    """An ISO 8601 date-time that states its UTC offset, e.g. 2026-12-22T14:00:00Z.

    A bare local time is refused rather than guessed: the form converts the
    origin's local time to an instant before sending it.
    """

    default_error_messages: ClassVar[dict[str, str]] = {
        "no_offset": "Include the UTC offset, e.g. 2026-12-22T14:00:00Z."
    }

    def to_internal_value(self, value: Any) -> datetime:
        if isinstance(value, str):
            parsed = parse_datetime(value)
            if parsed is not None and parsed.tzinfo is None:
                self.fail("no_offset")
        return super().to_internal_value(value)


class WeatherAnswerSerializer(serializers.Serializer):
    """One of the `weather_urls` of a 503, and what Open-Meteo answered the browser."""

    url = serializers.CharField(max_length=5_000)
    body = serializers.JSONField()


class PlanRequestSerializer(serializers.Serializer):
    origin = PointSerializer()
    destination = PointSerializer()
    departure = OffsetDateTimeField()
    load_lb = serializers.FloatField(min_value=0, max_value=MAX_LOAD_LB)
    interval_miles = serializers.ChoiceField(choices=SAMPLING_INTERVALS_MILES, default=25)
    weather_answers = WeatherAnswerSerializer(many=True, default=list, max_length=20)

    def validate_departure(self, value: datetime) -> datetime:
        now = timezone.now()
        if value < now - DEPARTURE_GRACE:
            raise serializers.ValidationError("Departure is in the past.")
        if value > now + MAX_DEPARTURE_AHEAD:
            raise serializers.ValidationError("Departure must be within the next 7 days.")
        return max(value, now)

    def validate_weather_answers(self, value: list[dict[str, Any]]) -> dict[LatLon, HourlyForecast]:
        try:
            return read_relayed(value)
        except WeatherError as exc:
            raise serializers.ValidationError(str(exc)) from exc

    def validate(self, attrs: dict[str, Any]) -> dict[str, Any]:
        if haversine_m(_latlon(attrs["origin"]), _latlon(attrs["destination"])) < METERS_PER_MILE:
            raise serializers.ValidationError("Origin and destination are the same place.")
        return attrs

    def trip(self) -> Trip:
        data = self.validated_data
        return Trip(
            origin=_latlon(data["origin"]),
            destination=_latlon(data["destination"]),
            departure=data["departure"],
            load_lb=data["load_lb"],
            interval_miles=data["interval_miles"],
        )


def _latlon(point: dict[str, float]) -> LatLon:
    return LatLon(point["lat"], point["lon"])

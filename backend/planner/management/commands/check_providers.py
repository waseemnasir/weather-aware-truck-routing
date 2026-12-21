"""Live check of the routing and weather providers.

    python manage.py check_providers                  # Dallas -> Chicago
    python manage.py check_providers --weather-only   # no TomTom key needed

Prints the routes TomTom offers, then the risk at every checkpoint's ETA.
"""

from __future__ import annotations

from collections import Counter
from datetime import UTC, datetime, timedelta

from django.conf import settings
from django.core.management.base import BaseCommand, CommandError, CommandParser

from planner.domain.checkpoints import place_checkpoints
from planner.domain.geo import METERS_PER_MILE, LatLon, Polyline
from planner.domain.risk import RiskLevel, assess
from planner.domain.route import RouteOption, TimeProfile
from planner.services.openmeteo import OpenMeteoClient, WeatherError
from planner.services.tomtom import RoutingError, TomTomRouter


def parse_latlon(text: str) -> LatLon:
    try:
        lat, lon = (float(part) for part in text.split(","))
    except ValueError as exc:
        raise CommandError(f"expected 'lat,lon', got {text!r}") from exc
    return LatLon(lat, lon)


def straight_route(origin: LatLon, destination: LatLon, mph: float = 55.0) -> RouteOption:
    """A straight line at a steady speed, so the weather check can run without TomTom."""
    line = Polyline.from_points([origin, destination])
    travel_time_s = line.length_m / (mph * METERS_PER_MILE) * 3600
    profile = TimeProfile.from_samples([], total_m=line.length_m, total_s=travel_time_s)
    return RouteOption(
        polyline=line, length_m=line.length_m, travel_time_s=travel_time_s, profile=profile
    )


def duration(seconds: float) -> str:
    minutes = round(seconds / 60)
    return f"{minutes // 60}h {minutes % 60:02d}m"


class Command(BaseCommand):
    help = "Calls TomTom and Open-Meteo for a sample trip and prints what came back."

    def add_arguments(self, parser: CommandParser) -> None:
        parser.add_argument("--origin", default="32.7767,-96.7970", help="lat,lon (Dallas, TX)")
        parser.add_argument(
            "--destination", default="41.8781,-87.6298", help="lat,lon (Chicago, IL)"
        )
        parser.add_argument("--load-lb", type=float, default=30_000)
        parser.add_argument("--interval-miles", type=float, default=50)
        parser.add_argument("--hours-ahead", type=float, default=1, help="departure from now")
        parser.add_argument(
            "--weather-only", action="store_true", help="skip TomTom; use a straight line"
        )

    def handle(self, *args: object, **options: object) -> None:
        origin = parse_latlon(str(options["origin"]))
        destination = parse_latlon(str(options["destination"]))
        load_lb = float(options["load_lb"])
        interval = float(options["interval_miles"])
        departure = datetime.now(UTC).replace(second=0, microsecond=0) + timedelta(
            hours=float(options["hours_ahead"])
        )

        if options["weather_only"]:
            routes = [straight_route(origin, destination)]
            self.stdout.write("Straight line at 55 mph (TomTom skipped)")
        else:
            routes = self._truck_routes(origin, destination, departure, load_lb)

        plans = [place_checkpoints(route, departure, interval) for route in routes]
        checkpoints = [checkpoint for plan in plans for checkpoint in plan]
        try:
            forecasts = OpenMeteoClient().hourly_forecasts(
                [c.position for c in checkpoints], max(c.eta for c in checkpoints)
            )
        except WeatherError as exc:
            raise CommandError(f"Open-Meteo: {exc}") from exc

        self.stdout.write(f"Open-Meteo: weather at each checkpoint's ETA, every {interval:g} mi")
        start = 0
        for letter, plan in zip("ABCDEF", plans, strict=False):
            levels: Counter[str] = Counter()
            worst: tuple[RiskLevel, str] | None = None
            for checkpoint, forecast in zip(
                plan, forecasts[start : start + len(plan)], strict=True
            ):
                conditions = forecast.conditions_at(checkpoint.eta) if forecast else None
                if conditions is None:
                    levels["no forecast"] += 1
                    continue
                result = assess(conditions, load_lb)
                levels[result.level.label] += 1
                detail = (
                    f"mile {checkpoint.miles:.0f}, ETA {checkpoint.eta:%a %H:%M} UTC, "
                    f"wind {conditions.wind_mph:g} mph (gust {conditions.gust_mph}), "
                    f"rain {conditions.rain_in_hr:.2f} in/hr, "
                    f"snow {conditions.snow_in_hr:.2f} in/hr"
                )
                if worst is None or result.level > worst[0]:
                    worst = (result.level, detail)
            start += len(plan)
            counts = ", ".join(f"{label} {count}" for label, count in sorted(levels.items()))
            self.stdout.write(f"  {letter}  {len(plan)} checkpoints: {counts}")
            if worst:
                self.stdout.write(f"     worst: {worst[0].label} at {worst[1]}")

    def _truck_routes(
        self, origin: LatLon, destination: LatLon, departure: datetime, load_lb: float
    ) -> list[RouteOption]:
        try:
            router = TomTomRouter(settings.TOMTOM_API_KEY)
            routes = router.truck_routes(origin, destination, departure=departure, load_lb=load_lb)
        except RoutingError as exc:
            raise CommandError(f"TomTom: {exc}") from exc
        self.stdout.write(
            f"TomTom: {len(routes)} truck route(s), departure {departure:%Y-%m-%d %H:%M} UTC, "
            f"load {load_lb:,.0f} lb"
        )
        for letter, route in zip("ABCDEF", routes, strict=False):
            self.stdout.write(
                f"  {letter}  {route.length_m / METERS_PER_MILE:7.1f} mi  "
                f"{duration(route.travel_time_s)}  traffic +{route.traffic_delay_s / 60:.0f} min  "
                f"{len(route.polyline.points):,} points  "
                f"{len(route.profile.distances_m)} timing samples  "
                f"via {', '.join(route.main_roads) or '-'}"
            )
        return routes

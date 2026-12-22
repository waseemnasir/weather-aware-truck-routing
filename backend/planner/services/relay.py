"""Forecasts that a browser fetched because Open-Meteo did not answer this server.

Open-Meteo counts its free calls per IP address, and a free host shares its address with
strangers, so the server can be refused before it has asked for anything. A browser has
an address of its own. The API therefore answers with the requests that failed (see
`WeatherUnavailable`), the browser makes them, and sends its request again with the answers.

The answers serve that one request. They never enter the shared cache, so nobody can feed
made-up weather to other drivers.
"""

from __future__ import annotations

from collections.abc import Iterable, Mapping, Sequence
from datetime import datetime
from typing import Any
from urllib.parse import parse_qs, urlsplit

from planner.domain.geo import LatLon
from planner.domain.weather import HourlyForecast
from planner.services.openmeteo import WeatherError, parse_answer, snap
from planner.services.planning import Weather


class RelayedWeather:
    """Takes the forecasts a browser sent, and gets those for any other place itself."""

    def __init__(self, relayed: Mapping[LatLon, HourlyForecast], client: Weather) -> None:
        self._relayed = relayed
        self._client = client

    def hourly_forecasts(
        self, places: Sequence[LatLon], until: datetime
    ) -> list[HourlyForecast | None]:
        others = [place for place in places if snap(place) not in self._relayed]
        fetched = iter(self._client.hourly_forecasts(others, until) if others else [])
        return [self._relayed.get(snap(place)) or next(fetched) for place in places]


def read_relayed(answers: Iterable[Mapping[str, Any]]) -> dict[LatLon, HourlyForecast]:
    """The forecasts in `answers`, each the `url` of a request and the `body` it returned."""
    found: dict[LatLon, HourlyForecast] = {}
    for answer in answers:
        query = parse_qs(urlsplit(answer["url"]).query)
        try:
            lats, lons = (query[name][0].split(",") for name in ("latitude", "longitude"))
            places = [LatLon(float(lat), float(lon)) for lat, lon in zip(lats, lons, strict=True)]
            found.update(zip(places, parse_answer(answer["body"], len(places)), strict=True))
        except (KeyError, TypeError, ValueError, AttributeError) as exc:
            raise WeatherError("This is not an answer from Open-Meteo") from exc
    return found

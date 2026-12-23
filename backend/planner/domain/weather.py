"""Hourly forecasts, and the weather a truck meets at a given moment."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime

from planner.domain.risk import Conditions

HOUR_S = 3600


@dataclass(frozen=True)
class HourlyForecast:
    """Hourly forecast for one place.

    `hours` are UTC hour starts in unix seconds, one hour apart. Wind speed is
    the value at each hour. Rain, snow and gusts are the total (or the maximum)
    over the hour *before* each timestamp, which is how Open-Meteo reports them.
    """

    hours: tuple[int, ...]
    wind_mph: tuple[float | None, ...]
    gust_mph: tuple[float | None, ...]
    rain_in: tuple[float | None, ...]  # rain + showers in the preceding hour
    snow_in: tuple[float | None, ...]  # snowfall in the preceding hour
    timezone: str = "UTC"
    utc_offset_s: int = 0

    def covers(self, first_ts: int, last_ts: int) -> bool:
        return bool(self.hours) and self.hours[0] <= first_ts and self.hours[-1] >= last_ts

    def window(self, first_hour: int, count: int) -> list[tuple[float, float, float] | None]:
        """(wind, rain, snow) for `count` clock hours from `first_hour` (unix seconds).

        These are the numbers `conditions_at` works from, rounded the same way: the wind at
        the start of each hour, to be interpolated towards the next, and the rain and snow
        falling during it.
        """
        rows: list[tuple[float, float, float] | None] = []
        offset = (first_hour - self.hours[0]) // HOUR_S if self.hours else 0
        for i in range(offset, offset + count):
            if i < 0 or i + 1 >= len(self.hours):
                rows.append(None)
                continue
            wind, rain, snow = self.wind_mph[i], self.rain_in[i + 1], self.snow_in[i + 1]
            missing = wind is None or rain is None or snow is None
            rows.append(None if missing else (round(wind, 1), round(rain, 2), round(snow, 2)))
        return rows

    def conditions_at(self, when: datetime) -> Conditions | None:
        """Weather at `when`, or None when the forecast does not reach that moment.

        Wind is interpolated between the hours on either side of `when`. Rain,
        snow and gusts come from the hour that contains `when`, which is stamped
        at its end. Values are rounded to 0.1 mph and 0.01 in, so the number the
        driver sees always matches the risk level it produced.
        """
        if when.tzinfo is None:
            raise ValueError("when must be timezone-aware")
        if not self.hours:
            return None
        ts = when.timestamp()
        i = int((ts - self.hours[0]) // HOUR_S)  # the hour that starts at or before `when`
        if i < 0 or i + 1 >= len(self.hours):
            return None
        wind_before, wind_after = self.wind_mph[i], self.wind_mph[i + 1]
        rain, snow, gust = self.rain_in[i + 1], self.snow_in[i + 1], self.gust_mph[i + 1]
        if wind_before is None or wind_after is None or rain is None or snow is None:
            return None
        share = (ts - self.hours[i]) / HOUR_S
        wind = round(wind_before + (wind_after - wind_before) * share, 1)
        return Conditions(
            wind_mph=wind,
            rain_in_hr=round(rain, 2),
            snow_in_hr=round(snow, 2),
            # The model's gust can come out below the interpolated wind; a gust is never weaker.
            gust_mph=None if gust is None else max(wind, round(gust, 1)),
        )

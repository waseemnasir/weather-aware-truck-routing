from datetime import UTC, datetime, timedelta

import pytest

from planner.domain.weather import HOUR_S, HourlyForecast

START = datetime(2026, 12, 22, 0, tzinfo=UTC)


def forecast(**changes) -> HourlyForecast:
    values = {
        "hours": tuple(int(START.timestamp()) + i * HOUR_S for i in range(4)),
        "wind_mph": (10.0, 20.0, 30.0, 40.0),
        "gust_mph": (15.0, 25.0, 35.0, 45.0),
        "rain_in": (0.0, 0.05, 0.123, 0.3),
        "snow_in": (0.0, 0.0, 0.6, 1.2),
    }
    values.update(changes)
    return HourlyForecast(**values)


def test_wind_is_interpolated_and_rain_comes_from_the_hour_under_way():
    conditions = forecast().conditions_at(START + timedelta(minutes=30))
    assert conditions.wind_mph == 15.0
    assert conditions.rain_in_hr == 0.05  # stamped 01:00, covers 00:00-01:00
    assert conditions.snow_in_hr == 0.0
    assert conditions.gust_mph == 25.0


def test_on_the_hour_uses_the_hour_that_starts():
    conditions = forecast().conditions_at(START + timedelta(hours=1))
    assert conditions.wind_mph == 20.0
    assert conditions.rain_in_hr == 0.12  # 0.123 rounded to 0.01 in
    assert conditions.snow_in_hr == 0.6


def test_a_gust_is_never_weaker_than_the_wind():
    conditions = forecast(gust_mph=(15.0, 12.0, 35.0, 45.0)).conditions_at(
        START + timedelta(minutes=30)
    )
    assert conditions.gust_mph == conditions.wind_mph == 15.0


def test_outside_the_forecast_there_is_no_answer():
    f = forecast()
    assert f.conditions_at(START - timedelta(minutes=1)) is None
    assert f.conditions_at(START + timedelta(hours=3, minutes=10)) is None  # needs 04:00


def test_missing_values_give_no_answer():
    f = forecast(wind_mph=(10.0, None, 30.0, 40.0))
    assert f.conditions_at(START + timedelta(minutes=30)) is None


def test_covers():
    f = forecast()
    first, last = f.hours[0], f.hours[-1]
    assert f.covers(first, last)
    assert not f.covers(first - HOUR_S, last)
    assert not f.covers(first, last + HOUR_S)


def test_the_map_gets_the_rain_that_the_checkpoint_shows():
    # Just under the Severe line: rounding it in two ways would put two levels on the screen.
    drizzle = forecast(rain_in=(0.0, 0.495, 0.495, 0.495))
    (_, rain, _), *_ = drizzle.window(int(START.timestamp()), 1)
    assert rain == drizzle.conditions_at(START + timedelta(minutes=30)).rain_in_hr == 0.49


def test_naive_times_are_rejected():
    with pytest.raises(ValueError):
        forecast().conditions_at(datetime(2026, 12, 22, 0, 30))

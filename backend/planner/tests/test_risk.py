import pytest

from planner.domain.risk import (
    RAIN_IN_PER_HR,
    SNOW_IN_PER_HR,
    WIND_MPH,
    Conditions,
    RiskLevel,
    assess,
    severity,
)

LOW, MODERATE, HIGH, SEVERE, NO_TRAVEL = RiskLevel


@pytest.mark.parametrize(
    ("mph", "expected"),
    [
        (0, LOW),
        (24.9, LOW),
        (25, MODERATE),
        (34.9, MODERATE),
        (35, HIGH),
        (44.9, HIGH),
        (45, SEVERE),
        (54.9, SEVERE),
        (55, NO_TRAVEL),
        (80, NO_TRAVEL),
    ],
)
def test_wind_bands(mph, expected):
    assert WIND_MPH.classify(mph) is expected


@pytest.mark.parametrize(
    ("in_per_hr", "expected"),
    [
        (0, LOW),
        (0.09, LOW),
        (0.10, MODERATE),
        (0.24, MODERATE),
        (0.25, HIGH),
        (0.49, HIGH),
        (0.50, SEVERE),
        (1.00, SEVERE),  # "No Travel" is > 1.00
        (1.01, NO_TRAVEL),
    ],
)
def test_rain_bands(in_per_hr, expected):
    assert RAIN_IN_PER_HR.classify(in_per_hr) is expected


@pytest.mark.parametrize(
    ("in_per_hr", "expected"),
    [
        (0, LOW),
        (0.49, LOW),
        (0.5, MODERATE),
        (0.99, MODERATE),
        (1.0, HIGH),
        (1.99, HIGH),
        (2.0, SEVERE),
        (3.0, SEVERE),  # "No Travel" is > 3.0
        (3.01, NO_TRAVEL),
    ],
)
def test_snow_bands(in_per_hr, expected):
    assert SNOW_IN_PER_HR.classify(in_per_hr) is expected


@pytest.mark.parametrize(
    ("wind_mph", "load_lb", "expected"),
    [
        (55, 0, NO_TRAVEL),  # >= 55 mph: No Travel for any load
        (60, 10_000, NO_TRAVEL),
        (50, 0, SEVERE),
        (50, 30_000, SEVERE),  # exactly 30,000 lb is not "more than 30,000"
        (50, 30_001, NO_TRAVEL),
        (45, 45_000, NO_TRAVEL),
        (54.9, 35_000, NO_TRAVEL),
        (40, 40_000, HIGH),  # exactly 40,000 lb is not "more than 40,000"
        (40, 40_001, SEVERE),
        (35, 50_000, SEVERE),
        (44.9, 45_000, SEVERE),
        (30, 80_000, MODERATE),  # a heavy load does not change lighter winds
    ],
)
def test_load_rules(wind_mph, load_lb, expected):
    calm = Conditions(wind_mph=wind_mph, rain_in_hr=0, snow_in_hr=0)
    assert assess(calm, load_lb).level is expected


def test_checkpoint_level_is_the_worst_condition():
    result = assess(Conditions(wind_mph=30, rain_in_hr=0.30, snow_in_hr=0), load_lb=20_000)
    assert (result.wind, result.rain, result.snow) == (MODERATE, HIGH, LOW)
    assert result.level is HIGH
    assert result.reasons == ("Rain 0.30 in/hr (High)",)


def test_reason_mentions_the_load_when_it_raised_the_level():
    result = assess(Conditions(wind_mph=38, rain_in_hr=0, snow_in_hr=0), load_lb=42_000)
    assert result.level is SEVERE
    assert result.reasons == ("Wind 38 mph with a 42,000 lb load (Severe)",)


def test_every_condition_at_the_top_level_is_a_reason():
    result = assess(Conditions(wind_mph=36, rain_in_hr=0, snow_in_hr=1.5), load_lb=20_000)
    assert result.level is HIGH
    assert result.reasons == ("Wind 36 mph (High)", "Snow 1.50 in/hr (High)")


def test_low_risk_has_no_reasons():
    result = assess(Conditions(wind_mph=10, rain_in_hr=0.02, snow_in_hr=0), load_lb=44_000)
    assert result.level is LOW
    assert result.reasons == ()


def test_level_labels():
    assert [level.label for level in RiskLevel] == [
        "Low",
        "Moderate",
        "High",
        "Severe",
        "No Travel",
    ]
    assert NO_TRAVEL.slug == "no_travel"


def test_severity_places_a_value_inside_its_band():
    calm = {"rain_in_hr": 0, "snow_in_hr": 0}
    assert severity(Conditions(wind_mph=30, **calm), 0).overall == pytest.approx(1.5)
    # 40 mph is halfway through High; a 42,000 lb load raises it one level.
    assert severity(Conditions(wind_mph=40, **calm), 42_000).overall == pytest.approx(2.5 + 1)


@pytest.mark.parametrize("load_lb", [0, 30_000, 30_001, 40_000, 40_001])
def test_severity_never_disagrees_with_the_rules(load_lb):
    winds = [*(step / 2 for step in range(150)), 24.9, 34.9, 44.9, 54.9, 200]
    rains = [0, 0.05, 0.10, 0.2, 0.25, 0.4, 0.50, 0.9, 1.00, 1.01, 4]
    snows = [0, 0.3, 0.5, 0.9, 1.0, 1.7, 2.0, 2.9, 3.0, 3.01, 9]
    for wind in winds:
        for rain, snow in zip(rains, snows, strict=True):
            conditions = Conditions(wind_mph=wind, rain_in_hr=rain, snow_in_hr=snow)
            rules, scale = assess(conditions, load_lb), severity(conditions, load_lb)
            assert int(scale.wind) == rules.wind
            assert int(scale.rain) == rules.rain
            assert int(scale.snow) == rules.snow
            assert int(scale.overall) == rules.level

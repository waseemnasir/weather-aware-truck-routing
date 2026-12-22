import pytest

from planner.domain.geo import METERS_PER_MILE
from planner.domain.recommend import RouteSummary, format_duration, rank, summarize, why_better
from planner.domain.risk import RiskLevel

LOW, MODERATE, HIGH, SEVERE, NO_TRAVEL = RiskLevel
MILE = METERS_PER_MILE


def summary(hours: float, **miles: float) -> RouteSummary:
    """A route summary from miles per level, e.g. summary(10, low=90, severe=10)."""
    return RouteSummary(
        travel_time_s=hours * 3600,
        miles_by_level={RiskLevel[name.upper()]: value for name, value in miles.items()},
    )


def test_summarize_counts_the_miles_each_checkpoint_speaks_for():
    result = summarize(
        [0, 25 * MILE, 50 * MILE, 60 * MILE], [LOW, SEVERE, HIGH, None], 60 * MILE, 3600
    )
    assert result.miles(LOW) == pytest.approx(12.5)
    assert result.miles(SEVERE) == pytest.approx(25)
    assert result.miles(HIGH) == pytest.approx(17.5)
    assert result.unknown_miles == pytest.approx(5)
    assert result.average_risk == pytest.approx((3 * 25 + 2 * 17.5) / 55)
    assert result.worst_level is SEVERE


def test_fewest_severe_miles_beats_a_faster_route():
    fast_but_severe = summary(8, low=480, severe=20)
    slow_but_calmer = summary(10, low=500, high=40)
    assert rank([fast_but_severe, slow_but_calmer]) == [1, 0]


def test_then_fewest_high_miles():
    assert rank([summary(8, low=480, high=20), summary(9, low=490, high=10)]) == [1, 0]


def test_then_lowest_average_risk():
    assert rank([summary(8, low=400, moderate=100), summary(9, low=480, moderate=20)]) == [1, 0]


def test_then_shortest_travel_time():
    assert rank([summary(9, low=500), summary(8, low=520)]) == [1, 0]


def test_full_ties_keep_the_providers_order():
    assert rank([summary(8, low=500), summary(8, low=500)]) == [0, 1]


def test_no_travel_ranks_last_even_when_fastest():
    closed = summary(6, low=490, no_travel=10)
    severe = summary(9, low=400, severe=100)
    assert rank([closed, severe]) == [1, 0]


def test_rounding_noise_does_not_outweigh_travel_time():
    # 0.02 mi more High is noise; the hour saved is real.
    assert rank([summary(9, low=500, high=10.0), summary(8, low=500, high=10.02)]) == [1, 0]


@pytest.mark.parametrize(
    ("best", "other", "phrase"),
    [
        (summary(10, low=500), summary(8, low=455, severe=45), "45 fewer Severe miles (0 vs 45)"),
        (
            summary(8, low=480, high=16.5),
            summary(8, low=470, high=25),
            "8 fewer High-risk miles (17 vs 25)",
        ),
        (
            summary(8, low=480, high=16.5),
            summary(8, low=480, high=16.9),
            "0.4 fewer High-risk miles (16.5 vs 16.9)",
        ),
        (summary(9, low=490, moderate=10), summary(8, low=400, moderate=100), "lower average risk"),
        (summary(8, low=500), summary(9.5, low=500), "same risk, 1h 30m faster"),
        (summary(8, low=500), summary(8, low=500), "same risk and travel time"),
    ],
)
def test_why_better(best, other, phrase):
    assert why_better(best, other).startswith(phrase)


def test_format_duration():
    assert format_duration(30) == "under a minute"
    assert format_duration(25 * 60) == "25 min"
    assert format_duration(3 * 3600 + 5 * 60) == "3h 05m"

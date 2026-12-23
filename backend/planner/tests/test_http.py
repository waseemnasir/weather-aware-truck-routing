import threading

import pytest

from planner.services.http import first_answer


def test_a_lost_request_is_asked_again_and_the_first_answer_counts():
    asked, finish = [], threading.Event()

    def ask():
        asked.append(1)
        if len(asked) == 1:
            finish.wait(10)  # the lost one
            return "late"
        return "in time"

    try:
        assert first_answer(ask, again_after_s=0.05) == "in time"
    finally:
        finish.set()
    assert len(asked) == 2


def test_an_answer_in_time_is_asked_for_once():
    asked = []
    assert first_answer(lambda: asked.append(1) or "yes", again_after_s=5) == "yes"
    assert len(asked) == 1


def test_a_failure_is_passed_on_without_asking_again():
    asked = []

    def ask():
        asked.append(1)
        raise ValueError("no")

    with pytest.raises(ValueError, match="no"):
        first_answer(ask, again_after_s=5)
    assert len(asked) == 1

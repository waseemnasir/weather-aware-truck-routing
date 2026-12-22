import logging

from django.conf import settings

from config.logs import RedactingFormatter


def test_api_keys_never_reach_the_logs():
    try:
        raise OSError("GET https://api.tomtom.com/x.json?travelMode=truck&key=SECRET&a=1 failed")
    except OSError as error:
        record = logging.LogRecord(
            "urllib3", logging.WARNING, __file__, 1, "Retrying %s", ("/x.json?key=SECRET",),
            (type(error), error, error.__traceback__),
        )  # fmt: skip
    text = RedactingFormatter().format(record)
    assert "SECRET" not in text
    assert text.count("key=***") >= 2  # in the message and in the traceback
    assert "travelMode=truck" in text


def test_the_console_uses_the_redacting_formatter():
    console = settings.LOGGING["handlers"]["console"]
    assert settings.LOGGING["formatters"][console["formatter"]]["()"].endswith("RedactingFormatter")

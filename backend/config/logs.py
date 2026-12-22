"""Log formatting that keeps API keys out of the logs."""

import logging
import re

_KEY_IN_URL = re.compile(r"([?&]key=)[^&\s'\")]+")


class RedactingFormatter(logging.Formatter):
    """TomTom takes its key in the URL, and libraries log URLs when a request fails."""

    def format(self, record: logging.LogRecord) -> str:
        return _KEY_IN_URL.sub(r"\1***", super().format(record))

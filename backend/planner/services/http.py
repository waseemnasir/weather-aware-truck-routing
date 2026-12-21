"""HTTP plumbing shared by the provider clients."""

from __future__ import annotations

import threading
from collections.abc import Callable

import requests
from requests.adapters import HTTPAdapter
from urllib3.util.retry import Retry

USER_AGENT = "weather-aware-truck-routing/1.0"


def new_session(retries: int = 2) -> requests.Session:
    """A session that retries dropped connections and 5xx answers, with backoff.

    429 is not retried: the providers' limits are per minute or per day, so a
    quick retry would only make the user wait longer for the same error.
    """
    retry = Retry(
        total=retries,
        backoff_factor=0.5,
        status_forcelist=(500, 502, 503, 504),
        allowed_methods=frozenset({"GET"}),
        raise_on_status=False,
    )
    session = requests.Session()
    session.mount("https://", HTTPAdapter(max_retries=retry))
    session.headers["User-Agent"] = USER_AGENT
    return session


class ThreadLocalSessions:
    """Gives each thread its own session, since requests.Session is not thread-safe."""

    def __init__(self, factory: Callable[[], requests.Session] = new_session) -> None:
        self._factory = factory
        self._local = threading.local()

    def get(self) -> requests.Session:
        session = getattr(self._local, "session", None)
        if session is None:
            session = self._local.session = self._factory()
        return session

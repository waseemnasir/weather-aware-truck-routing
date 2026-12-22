"""HTTP plumbing shared by the provider clients."""

from __future__ import annotations

import threading

import requests
from requests.adapters import HTTPAdapter
from urllib3.util.retry import Retry

USER_AGENT = "weather-aware-truck-routing/1.0"
MAX_CONNECTIONS = 16


class ThreadLocalSessions:
    """A session per thread over one shared pool of connections.

    requests.Session is not thread-safe, but the connection pool underneath is.
    Sharing it lets every thread reuse open connections instead of paying for a
    new TLS handshake, which takes longer than most of the requests themselves.

    Dropped connections and 5xx answers are retried with backoff. 429 is retried only when
    the provider's limit is per second (`retry_429`). A `Retry-After` is never waited for:
    urllib3 would sleep through that minute, or that day, with the user's request open.
    """

    def __init__(self, retries: int = 2, *, retry_429: bool = False) -> None:
        retry = Retry(
            total=retries,
            backoff_factor=0.5,
            status_forcelist=(500, 502, 503, 504, *((429,) if retry_429 else ())),
            allowed_methods=frozenset({"GET", "POST"}),  # TomTom's POST only reads, too
            respect_retry_after_header=False,
            raise_on_status=False,
        )
        self._adapter = HTTPAdapter(max_retries=retry, pool_maxsize=MAX_CONNECTIONS)
        self._local = threading.local()

    def get(self) -> requests.Session:
        session = getattr(self._local, "session", None)
        if session is None:
            session = self._local.session = requests.Session()
            session.mount("https://", self._adapter)
            session.headers["User-Agent"] = USER_AGENT
        return session

import pytest
from django.conf import settings
from django.core.cache import caches


@pytest.fixture(autouse=True)
def _empty_caches():
    """Each test starts with empty caches, including the API's rate-limit counters."""
    for alias in settings.CACHES:
        caches[alias].clear()

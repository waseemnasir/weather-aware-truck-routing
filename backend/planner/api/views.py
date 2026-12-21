"""HTTP endpoints."""

from rest_framework.decorators import api_view
from rest_framework.request import Request
from rest_framework.response import Response


@api_view(["GET"])
def health(request: Request) -> Response:
    """Liveness check; the frontend also calls it on load to wake a sleeping server."""
    return Response({"status": "ok"})

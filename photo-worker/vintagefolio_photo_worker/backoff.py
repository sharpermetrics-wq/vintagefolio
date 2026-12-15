"""Idle backoff for queue polling.

Every worker polls its claim RPC on a fixed interval, so an empty queue costs one
API request per interval, forever. Each request is an API-gateway log event, and
that traffic alone consumed 2.65 GB of the 1 GB/month log-ingestion allowance.

Rule: poll at the normal cadence while jobs are being claimed, and stretch the
wait geometrically while claims keep coming back empty. A claimed job resets the
delay, so a busy queue is served exactly as before — only idle polling slows.

Tunable without a code change:
    PHOTO_WORKER_MAX_IDLE_SECONDS   cap for the idle wait (default 30)
"""

from __future__ import annotations

import os

DEFAULT_MAX_IDLE_SECONDS = 30.0
ENV_MAX_IDLE = "PHOTO_WORKER_MAX_IDLE_SECONDS"


def max_idle_seconds(default: float = DEFAULT_MAX_IDLE_SECONDS) -> float:
    """Cap from the environment, falling back to *default* on anything unusable."""
    raw = os.environ.get(ENV_MAX_IDLE, "").strip()
    if not raw:
        return default
    try:
        value = float(raw)
    except ValueError:
        return default
    return value if value > 0 else default


class IdleBackoff:
    """Geometric idle backoff that never delays a queue with work in it."""

    def __init__(self, base: float, cap: float | None = None) -> None:
        if base <= 0:
            raise ValueError("base poll interval must be positive")
        self.base = float(base)
        self.cap = max(float(max_idle_seconds() if cap is None else cap), self.base)
        self._next = self.base

    @property
    def delay(self) -> float:
        """The wait the next empty poll will use."""
        return self._next

    def reset(self) -> None:
        """Called when a job was claimed: go back to the fast cadence."""
        self._next = self.base

    def advance(self) -> float:
        """Wait to use now; grow the wait for the following empty poll."""
        wait = self._next
        self._next = min(self._next * 2, self.cap)
        return wait

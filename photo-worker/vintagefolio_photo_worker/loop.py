"""Background job loop: drain the enhance queue on /wake, otherwise sweep every N seconds."""
from __future__ import annotations

import logging
import os
import threading

from . import run_once
from .backoff import IdleBackoff

log = logging.getLogger('vintagefolio_photo_worker')

DEFAULT_FALLBACK_SECONDS = 120.0
ENV_FALLBACK = 'PHOTO_POLL_FALLBACK_SECONDS'


def fallback_seconds(env=None) -> float:
    env = os.environ if env is None else env
    raw = (env.get(ENV_FALLBACK) or '').strip()
    try:
        value = float(raw) if raw else DEFAULT_FALLBACK_SECONDS
    except ValueError:
        return DEFAULT_FALLBACK_SECONDS
    return value if value > 0 else DEFAULT_FALLBACK_SECONDS


class WorkerLoop:
    """Single consumer. ``wake()`` is cheap and thread-safe; sweeps never overlap."""

    def __init__(self, store, enhance, engine_version, *, fallback=None, thumbnail=None):
        self.store = store
        self.enhance = enhance
        self.engine_version = engine_version
        self.thumbnail = thumbnail
        self.fallback = fallback_seconds() if fallback is None else float(fallback)
        self._wake = threading.Event()
        self._stop = threading.Event()
        self._thread: threading.Thread | None = None
        self._errors = IdleBackoff(5.0, cap=self.fallback)
        self.sweeps = 0
        self.processed = 0

    def wake(self) -> None:
        self._wake.set()

    def drain(self) -> int:
        """Claim and process jobs until the queue is empty. Logs only when work happened."""
        count = 0
        while not self._stop.is_set() and run_once(self.store, self.enhance, self.engine_version, self.thumbnail):
            count += 1
        self.sweeps += 1
        self.processed += count
        if count:
            log.info('processed %d photo job(s)', count)
        return count

    def run(self) -> None:
        while not self._stop.is_set():
            # Clear first: a wake that lands mid-drain triggers one more sweep.
            self._wake.clear()
            try:
                self.drain()
                self._errors.reset()
                wait = self.fallback
            except Exception as exc:  # noqa: BLE001 - keep the loop alive; never log bodies
                wait = self._errors.advance()
                log.warning('photo sweep failed (%s); retrying in %.0fs', type(exc).__name__, wait)
            self._wake.wait(timeout=wait)

    def start(self) -> None:
        if self._thread and self._thread.is_alive():
            return
        self._stop.clear()
        self._thread = threading.Thread(target=self.run, name='photo-worker-loop', daemon=True)
        self._thread.start()

    def stop(self, timeout: float = 5.0) -> None:
        self._stop.set()
        self._wake.set()
        if self._thread:
            self._thread.join(timeout)

    @property
    def alive(self) -> bool:
        return bool(self._thread and self._thread.is_alive())

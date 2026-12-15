"""Polling cadence: idle queues stretch out, busy queues stay fast."""

from __future__ import annotations

import os
import unittest
from unittest import mock

from vintagefolio_photo_worker.backoff import IdleBackoff, max_idle_seconds


class IdleBackoffTests(unittest.TestCase):
    def test_idle_polling_stretches_geometrically(self) -> None:
        backoff = IdleBackoff(3.0, cap=30.0)
        waits = [backoff.advance() for _ in range(6)]
        self.assertEqual(waits, [3.0, 6.0, 12.0, 24.0, 30.0, 30.0])

    def test_claimed_job_returns_to_fast_cadence(self) -> None:
        backoff = IdleBackoff(3.0, cap=30.0)
        for _ in range(4):
            backoff.advance()
        backoff.reset()
        self.assertEqual(backoff.advance(), 3.0)

    def test_cap_is_never_below_base(self) -> None:
        backoff = IdleBackoff(3.0, cap=1.0)
        self.assertEqual(backoff.advance(), 3.0)

    def test_base_must_be_positive(self) -> None:
        with self.assertRaises(ValueError):
            IdleBackoff(0)

    def test_idle_hour_costs_a_fraction_of_fixed_polling(self) -> None:
        backoff = IdleBackoff(3.0, cap=30.0)
        elapsed = 0.0
        polls = 0
        while elapsed < 3600:
            elapsed += backoff.advance()
            polls += 1
        self.assertLess(polls, 130)  # fixed 3s polling would be 1200

    def test_env_override_and_fallback(self) -> None:
        with mock.patch.dict(os.environ, {"PHOTO_WORKER_MAX_IDLE_SECONDS": "8"}):
            self.assertEqual(max_idle_seconds(), 8.0)
        with mock.patch.dict(os.environ, {"PHOTO_WORKER_MAX_IDLE_SECONDS": ""}):
            self.assertEqual(max_idle_seconds(), 30.0)


if __name__ == "__main__":
    unittest.main()
